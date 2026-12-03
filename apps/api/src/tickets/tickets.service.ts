import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canTransition, type JwtClaims, type TicketStatus } from '@supportdesk/shared';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Db, DbService } from '../db/db.service';
import { ticketComments, ticketEvents, tickets, users } from '../db/schema';
import type {
  CreateCommentInput,
  CreateTicketInput,
  ListTicketsQuery,
  UpdateTicketInput,
} from './tickets.dto';

const assignee = alias(users, 'assignee');
const creator = alias(users, 'creator');

const isStaff = (actor: JwtClaims) => actor.role === 'admin' || actor.role === 'agent';

/** Escapes LIKE wildcards so user input is matched literally. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** "TCK-12", "tck12" or "12" -> 12. */
export function parseTicketNumber(q: string): number | null {
  const m = /^(?:tck-?)?(\d{1,9})$/i.exec(q.trim());
  return m ? Number(m[1]) : null;
}

const PRIORITY_RANK = sql`array_position(ARRAY['urgent','high','medium','low']::ticket_priority[], ${tickets.priority})`;

const summaryColumns = {
  id: tickets.id,
  number: tickets.number,
  title: tickets.title,
  status: tickets.status,
  priority: tickets.priority,
  category: tickets.category,
  dueAt: tickets.dueAt,
  createdAt: tickets.createdAt,
  updatedAt: tickets.updatedAt,
  createdById: creator.id,
  createdByName: creator.name,
  assigneeId: assignee.id,
  assigneeName: assignee.name,
};

type SummaryRow = {
  id: string;
  number: number;
  title: string;
  status: TicketStatus;
  priority: (typeof tickets.$inferSelect)['priority'];
  category: string | null;
  dueAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  createdById: string;
  createdByName: string;
  assigneeId: string | null;
  assigneeName: string | null;
};

function toSummary(r: SummaryRow) {
  return {
    id: r.id,
    number: r.number,
    key: `TCK-${r.number}`,
    title: r.title,
    status: r.status,
    priority: r.priority,
    category: r.category,
    createdBy: { id: r.createdById, name: r.createdByName },
    assignee: r.assigneeId ? { id: r.assigneeId, name: r.assigneeName ?? '' } : null,
    dueAt: r.dueAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

@Injectable()
export class TicketsService {
  constructor(private readonly dbs: DbService) {}

  list(actor: JwtClaims, q: ListTicketsQuery) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const conds: (SQL | undefined)[] = [];
      // Customers only ever see their own tickets.
      if (!isStaff(actor)) conds.push(eq(tickets.createdBy, actor.sub));
      if (q.status) conds.push(inArray(tickets.status, q.status));
      if (q.priority) conds.push(inArray(tickets.priority, q.priority));
      if (q.assignee === 'me') conds.push(eq(tickets.assigneeId, actor.sub));
      else if (q.assignee === 'unassigned') conds.push(isNull(tickets.assigneeId));
      else if (q.assignee) conds.push(eq(tickets.assigneeId, q.assignee));
      if (q.category) conds.push(eq(tickets.category, q.category));
      if (q.from) conds.push(gte(tickets.createdAt, q.from));
      if (q.to) conds.push(lte(tickets.createdAt, q.to));
      if (q.q) {
        const num = parseTicketNumber(q.q);
        conds.push(
          or(
            sql`${tickets.searchTsv} @@ websearch_to_tsquery('english', ${q.q})`,
            ilike(tickets.title, `%${escapeLike(q.q)}%`),
            num !== null ? eq(tickets.number, num) : undefined,
          ),
        );
      }
      const where = and(...conds);

      const order: SQL[] = {
        newest: [desc(tickets.createdAt)],
        oldest: [asc(tickets.createdAt)],
        updated: [desc(tickets.updatedAt)],
        priority: [asc(PRIORITY_RANK), desc(tickets.createdAt)],
      }[q.sort];

      const rows = await tx
        .select(summaryColumns)
        .from(tickets)
        .innerJoin(creator, eq(creator.id, tickets.createdBy))
        .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
        .where(where)
        .orderBy(...order, desc(tickets.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);

      const [{ total }] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(tickets)
        .where(where);

      return { items: rows.map((r) => toSummary(r as SummaryRow)), page: q.page, pageSize: q.pageSize, total };
    });
  }

  get(actor: JwtClaims, id: string) {
    return this.dbs.withTenant(actor.tenantId, (tx) => this.loadDetail(tx, actor, id));
  }

  create(actor: JwtClaims, input: CreateTicketInput) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const [t] = await tx
        .insert(tickets)
        .values({
          tenantId: actor.tenantId,
          title: input.title,
          description: input.description,
          priority: input.priority,
          category: input.category ?? null,
          createdBy: actor.sub,
        })
        .returning({ id: tickets.id });
      await this.event(tx, actor, t.id, 'created', null, null);
      return this.loadDetail(tx, actor, t.id);
    });
  }

  update(actor: JwtClaims, id: string, input: UpdateTicketInput) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const before = await this.loadRow(tx, actor, id);
      await tx
        .update(tickets)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(tickets.id, id));
      if (input.priority && input.priority !== before.priority) {
        await this.event(tx, actor, id, 'priority', before.priority, input.priority);
      }
      const other = Object.keys(input).filter((k) => k !== 'priority');
      if (other.length) await this.event(tx, actor, id, 'updated', null, other.join(', '));
      return this.loadDetail(tx, actor, id);
    });
  }

  changeStatus(actor: JwtClaims, id: string, status: TicketStatus) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const before = await this.loadRow(tx, actor, id);
      if (!isStaff(actor) && status !== 'closed') {
        throw new ForbiddenException('Customers can only close their own tickets');
      }
      if (before.status !== status) {
        if (!canTransition(before.status, status)) {
          throw new BadRequestException(`A ticket cannot move from ${before.status} to ${status}`);
        }
        await tx.update(tickets).set({ status, updatedAt: new Date() }).where(eq(tickets.id, id));
        await this.event(tx, actor, id, 'status', before.status, status);
      }
      return this.loadDetail(tx, actor, id);
    });
  }

  assign(actor: JwtClaims, id: string, assigneeId: string | null) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const before = await this.loadRow(tx, actor, id);
      if (actor.role === 'agent') {
        const selfAssign = assigneeId === actor.sub;
        const selfUnassign = assigneeId === null && before.assigneeId === actor.sub;
        if (!selfAssign && !selfUnassign) {
          throw new ForbiddenException('Agents can only assign tickets to themselves');
        }
      }

      let newName: string | null = null;
      if (assigneeId) {
        const [target] = await tx
          .select({ name: users.name })
          .from(users)
          .where(and(eq(users.id, assigneeId), eq(users.isActive, true), ne(users.role, 'customer')));
        if (!target) throw new BadRequestException('Assignee must be an active agent or admin in your company');
        newName = target.name;
      }

      if (before.assigneeId !== assigneeId) {
        let oldName: string | null = null;
        if (before.assigneeId) {
          const [prev] = await tx.select({ name: users.name }).from(users).where(eq(users.id, before.assigneeId));
          oldName = prev?.name ?? null;
        }
        await tx.update(tickets).set({ assigneeId, updatedAt: new Date() }).where(eq(tickets.id, id));
        await this.event(tx, actor, id, 'assigned', oldName, newName);
      }
      return this.loadDetail(tx, actor, id);
    });
  }

  listComments(actor: JwtClaims, id: string) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      await this.loadRow(tx, actor, id);
      return this.loadComments(tx, actor, id);
    });
  }

  addComment(actor: JwtClaims, id: string, input: CreateCommentInput) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const ticket = await this.loadRow(tx, actor, id);
      if (input.isInternal && !isStaff(actor)) {
        throw new ForbiddenException('Only staff can add internal notes');
      }
      const [c] = await tx
        .insert(ticketComments)
        .values({
          tenantId: actor.tenantId,
          ticketId: id,
          authorId: actor.sub,
          body: input.body,
          isInternal: input.isInternal,
        })
        .returning({ id: ticketComments.id });

      // A customer reply hands the ticket back to the support team.
      const reopen = !isStaff(actor) && ticket.status === 'waiting_on_customer';
      await tx
        .update(tickets)
        .set(reopen ? { status: 'in_progress', updatedAt: new Date() } : { updatedAt: new Date() })
        .where(eq(tickets.id, id));
      if (reopen) await this.event(tx, actor, id, 'status', ticket.status, 'in_progress');

      const comments = await this.loadComments(tx, actor, id);
      return comments.find((x) => x.id === c.id)!;
    });
  }

  // ---- helpers (run inside a tenant transaction) ----

  /** Loads the raw ticket, enforcing that customers can only reach their own (404 otherwise). */
  private async loadRow(tx: Db, actor: JwtClaims, id: string) {
    const [row] = await tx.select().from(tickets).where(eq(tickets.id, id)).limit(1);
    if (!row || (!isStaff(actor) && row.createdBy !== actor.sub)) {
      throw new NotFoundException('Ticket not found');
    }
    return row;
  }

  private async loadDetail(tx: Db, actor: JwtClaims, id: string) {
    const row = await this.loadRow(tx, actor, id);
    const [summary] = await tx
      .select(summaryColumns)
      .from(tickets)
      .innerJoin(creator, eq(creator.id, tickets.createdBy))
      .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
      .where(eq(tickets.id, id));

    const events = isStaff(actor)
      ? (
          await tx
            .select({
              id: ticketEvents.id,
              type: ticketEvents.type,
              oldValue: ticketEvents.oldValue,
              newValue: ticketEvents.newValue,
              createdAt: ticketEvents.createdAt,
              actorId: users.id,
              actorName: users.name,
            })
            .from(ticketEvents)
            .leftJoin(users, eq(users.id, ticketEvents.actorId))
            .where(eq(ticketEvents.ticketId, id))
            .orderBy(asc(ticketEvents.createdAt))
        ).map((e) => ({
          id: e.id,
          type: e.type,
          oldValue: e.oldValue,
          newValue: e.newValue,
          actor: e.actorId ? { id: e.actorId, name: e.actorName ?? '' } : null,
          createdAt: e.createdAt,
        }))
      : [];

    return {
      ...toSummary(summary as SummaryRow),
      description: row.description,
      comments: await this.loadComments(tx, actor, id),
      events,
    };
  }

  private async loadComments(tx: Db, actor: JwtClaims, ticketId: string) {
    const conds = [eq(ticketComments.ticketId, ticketId)];
    if (!isStaff(actor)) conds.push(eq(ticketComments.isInternal, false));
    const rows = await tx
      .select({
        id: ticketComments.id,
        body: ticketComments.body,
        isInternal: ticketComments.isInternal,
        createdAt: ticketComments.createdAt,
        authorId: users.id,
        authorName: users.name,
        authorRole: users.role,
      })
      .from(ticketComments)
      .innerJoin(users, eq(users.id, ticketComments.authorId))
      .where(and(...conds))
      .orderBy(asc(ticketComments.createdAt), asc(ticketComments.id));
    return rows.map((r) => ({
      id: r.id,
      body: r.body,
      isInternal: r.isInternal,
      author: { id: r.authorId, name: r.authorName, role: r.authorRole },
      createdAt: r.createdAt,
    }));
  }

  private async event(
    tx: Db,
    actor: JwtClaims,
    ticketId: string,
    type: string,
    oldValue: string | null,
    newValue: string | null,
  ) {
    await tx.insert(ticketEvents).values({
      tenantId: actor.tenantId,
      ticketId,
      actorId: actor.sub,
      type,
      oldValue,
      newValue,
    });
  }
}
