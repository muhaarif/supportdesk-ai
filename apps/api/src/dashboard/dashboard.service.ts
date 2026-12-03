import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtClaims } from '@supportdesk/shared';
import { sql, type SQL } from 'drizzle-orm';
import Redis from 'ioredis';
import { Db, DbService } from '../db/db.service';
import { REDIS } from '../redis/redis.module';

const CACHE_SECONDS = 60;
const UNRESOLVED = sql`('open','in_progress','waiting_on_customer')`;

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const hours = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);

async function rows(tx: Db, query: SQL): Promise<Row[]> {
  const res = await tx.execute(query);
  return res.rows as Row[];
}

/**
 * Ticket statistics for the dashboard. Admins see the whole company; agents see their own
 * queue (tickets assigned to them). Results are cached in Redis for 60 seconds per scope.
 * All queries run inside the tenant transaction, so RLS scopes them to one company.
 */
@Injectable()
export class DashboardService {
  private readonly budget: number;

  constructor(
    private readonly dbs: DbService,
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService,
  ) {
    this.budget = config.get<number>('AI_DAILY_TOKEN_BUDGET') ?? 200_000;
  }

  async stats(actor: JwtClaims, refresh = false) {
    const company = actor.role === 'admin';
    const key = `dash:${actor.tenantId}:${company ? 'company' : actor.sub}`;
    if (!refresh) {
      const cached = await this.redis.get(key);
      if (cached) return { ...JSON.parse(cached), cached: true };
    }
    const result = await this.dbs.withTenant(actor.tenantId, (tx) => this.compute(tx, actor, company));
    await this.redis.set(key, JSON.stringify(result), 'EX', CACHE_SECONDS);
    return { ...result, cached: false };
  }

  private async compute(tx: Db, actor: JwtClaims, company: boolean) {
    // Agents: only tickets assigned to them.
    const scope = company ? sql`true` : sql`t.assignee_id = ${actor.sub}`;

    const [k] = await rows(
      tx,
      sql`SELECT
            count(*) FILTER (WHERE t.status IN ${UNRESOLVED})::int AS open,
            count(*) FILTER (WHERE t.status IN ${UNRESOLVED} AND t.assignee_id IS NULL)::int AS unassigned,
            count(*) FILTER (WHERE t.status IN ${UNRESOLVED} AND t.due_at < now())::int AS overdue,
            count(*) FILTER (WHERE t.status IN ${UNRESOLVED} AND t.priority = 'urgent')::int AS urgent,
            count(*) FILTER (WHERE t.created_at >= now() - interval '30 days')::int AS created_30d,
            count(*)::int AS total
          FROM tickets t WHERE ${scope}`,
    );

    // Hours from ticket creation to the first public reply by staff (tickets of the last 30 days).
    const [fr] = await rows(
      tx,
      sql`SELECT avg(extract(epoch FROM r.first_at - t.created_at) / 3600)::float8 AS hours, count(*)::int AS n
          FROM tickets t
          JOIN LATERAL (
            SELECT min(c.created_at) AS first_at
            FROM ticket_comments c JOIN users u ON u.id = c.author_id
            WHERE c.ticket_id = t.id AND NOT c.is_internal AND u.role <> 'customer'
          ) r ON r.first_at IS NOT NULL
          WHERE t.created_at >= now() - interval '30 days' AND ${scope}`,
    );

    // Hours from creation to first resolution, for tickets resolved in the last 30 days.
    const [rs] = await rows(
      tx,
      sql`SELECT avg(extract(epoch FROM r.at - t.created_at) / 3600)::float8 AS hours, count(*)::int AS n
          FROM tickets t
          JOIN LATERAL (
            SELECT min(e.created_at) AS at FROM ticket_events e
            WHERE e.ticket_id = t.id AND e.type = 'status' AND e.new_value IN ('resolved','closed')
          ) r ON r.at IS NOT NULL
          WHERE r.at >= now() - interval '30 days' AND ${scope}`,
    );

    const byStatus = await rows(
      tx,
      sql`SELECT s.status, count(t.id)::int AS count
          FROM unnest(enum_range(NULL::ticket_status)) AS s(status)
          LEFT JOIN tickets t ON t.status = s.status AND ${scope}
          GROUP BY s.status ORDER BY array_position(enum_range(NULL::ticket_status), s.status)`,
    );

    const byPriority = await rows(
      tx,
      sql`SELECT p.priority, count(t.id)::int AS count
          FROM unnest(enum_range(NULL::ticket_priority)) AS p(priority)
          LEFT JOIN tickets t ON t.priority = p.priority AND t.status IN ${UNRESOLVED} AND ${scope}
          GROUP BY p.priority ORDER BY array_position(enum_range(NULL::ticket_priority), p.priority) DESC`,
    );

    // Created vs resolved per UTC day, last 30 days (zero-filled).
    const perDay = await rows(
      tx,
      sql`WITH days AS (
            SELECT generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') AS d
          )
          SELECT to_char(d, 'YYYY-MM-DD') AS day,
            (SELECT count(*) FROM tickets t
               WHERE ${scope} AND t.created_at >= d AND t.created_at < d + interval '1 day')::int AS created,
            (SELECT count(*) FROM ticket_events e JOIN tickets t ON t.id = e.ticket_id
               WHERE ${scope} AND e.type = 'status'
                 AND e.new_value IN ('resolved','closed')
                 AND coalesce(e.old_value, '') NOT IN ('resolved','closed')
                 AND e.created_at >= d AND e.created_at < d + interval '1 day')::int AS resolved
          FROM days ORDER BY d`,
    );

    const base = {
      generatedAt: new Date().toISOString(),
      scope: company ? ('company' as const) : ('mine' as const),
      kpis: {
        open: num(k.open),
        unassigned: num(k.unassigned),
        overdue: num(k.overdue),
        urgent: num(k.urgent),
        createdLast30Days: num(k.created_30d),
        total: num(k.total),
        avgFirstResponseHours: num(fr.n) ? hours(fr.hours) : null,
        avgResolutionHours: num(rs.n) ? hours(rs.hours) : null,
      },
      byStatus: byStatus.map((r) => ({ status: String(r.status), count: num(r.count) })),
      openByPriority: byPriority.map((r) => ({ priority: String(r.priority), count: num(r.count) })),
      perDay: perDay.map((r) => ({ day: String(r.day), created: num(r.created), resolved: num(r.resolved) })),
    };
    if (!company) return base;

    const agents = await rows(
      tx,
      sql`SELECT u.id, u.name, u.role,
            count(t.id) FILTER (WHERE t.status IN ${UNRESOLVED})::int AS open,
            count(t.id) FILTER (WHERE t.status IN ${UNRESOLVED} AND t.priority IN ('high','urgent'))::int AS high_priority,
            count(t.id) FILTER (WHERE t.status IN ('resolved','closed') AND t.updated_at >= now() - interval '30 days')::int AS resolved_30d
          FROM users u LEFT JOIN tickets t ON t.assignee_id = u.id
          WHERE u.role <> 'customer' AND u.is_active
          GROUP BY u.id ORDER BY open DESC, u.name`,
    );

    const [ai] = await rows(
      tx,
      sql`SELECT
            coalesce(sum(tokens_used) FILTER (WHERE created_at >= date_trunc('day', now())), 0)::int AS tokens_today,
            count(*) FILTER (WHERE kind = 'summary' AND created_at >= now() - interval '30 days')::int AS summaries_30d,
            count(*) FILTER (WHERE kind = 'reply' AND created_at >= now() - interval '30 days')::int AS replies_30d
          FROM ai_outputs`,
    );

    const [kb] = await rows(
      tx,
      sql`SELECT count(*) FILTER (WHERE status = 'published')::int AS published,
                 count(*) FILTER (WHERE status = 'draft')::int AS drafts
          FROM kb_articles`,
    );

    return {
      ...base,
      agents: agents.map((a) => ({
        id: String(a.id),
        name: String(a.name),
        role: String(a.role),
        open: num(a.open),
        highPriority: num(a.high_priority),
        resolvedLast30Days: num(a.resolved_30d),
      })),
      ai: {
        tokensToday: num(ai.tokens_today),
        dailyBudget: this.budget,
        summariesLast30Days: num(ai.summaries_30d),
        repliesLast30Days: num(ai.replies_30d),
      },
      kb: { published: num(kb.published), drafts: num(kb.drafts) },
    };
  }
}
