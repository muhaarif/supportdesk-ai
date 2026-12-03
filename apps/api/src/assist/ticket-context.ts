import { createHash } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db/db.service';
import { ticketComments, tickets, users } from '../db/schema';

export type AiKind = 'summary' | 'reply';

export interface ContextMessage {
  id: string;
  authorName: string;
  authorRole: 'admin' | 'agent' | 'customer';
  isInternal: boolean;
  body: string;
  createdAt: Date;
}

/** Everything the assistant may look at for one ticket (staff view, incl. internal notes). */
export interface TicketContext {
  id: string;
  key: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  category: string | null;
  requesterName: string;
  assigneeName: string | null;
  createdAt: Date;
  messages: ContextMessage[];
}

const requester = alias(users, 'requester');
const assignee = alias(users, 'assignee');

/** Loads a ticket's context inside a tenant transaction; null when it does not exist. */
export async function loadTicketContext(tx: Db, ticketId: string): Promise<TicketContext | null> {
  const [t] = await tx
    .select({
      id: tickets.id,
      number: tickets.number,
      title: tickets.title,
      description: tickets.description,
      status: tickets.status,
      priority: tickets.priority,
      category: tickets.category,
      createdAt: tickets.createdAt,
      requesterName: requester.name,
      assigneeName: assignee.name,
    })
    .from(tickets)
    .innerJoin(requester, eq(requester.id, tickets.createdBy))
    .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
    .where(eq(tickets.id, ticketId))
    .limit(1);
  if (!t) return null;

  const messages = await tx
    .select({
      id: ticketComments.id,
      authorName: users.name,
      authorRole: users.role,
      isInternal: ticketComments.isInternal,
      body: ticketComments.body,
      createdAt: ticketComments.createdAt,
    })
    .from(ticketComments)
    .innerJoin(users, eq(users.id, ticketComments.authorId))
    .where(eq(ticketComments.ticketId, ticketId))
    .orderBy(asc(ticketComments.createdAt), asc(ticketComments.id));

  return {
    id: t.id,
    key: `TCK-${t.number}`,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    category: t.category,
    requesterName: t.requesterName,
    assigneeName: t.assigneeName,
    createdAt: t.createdAt,
    messages,
  };
}

/**
 * Cache key for an AI output: changes whenever anything the assistant would read changes
 * (or the model does), so an unchanged ticket reuses the stored result with no LLM call.
 */
export function contextHash(ctx: TicketContext, kind: AiKind, model: string): string {
  const material = {
    kind,
    model,
    title: ctx.title,
    description: ctx.description,
    status: ctx.status,
    priority: ctx.priority,
    assignee: ctx.assigneeName,
    // Replies never read internal notes, so adding one doesn't invalidate a reply.
    messages: ctx.messages
      .filter((m) => kind === 'summary' || !m.isInternal)
      .map((m) => [m.id, m.body, m.isInternal]),
  };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}
