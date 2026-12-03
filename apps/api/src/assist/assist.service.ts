import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtClaims } from '@supportdesk/shared';
import { Queue } from 'bullmq';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { AiRouter } from '../ai/ai-router';
import { RateLimitService } from '../common/rate-limit.service';
import { Db, DbService } from '../db/db.service';
import { aiOutputs } from '../db/schema';
import { AI_QUEUE_TOKEN } from '../queue/queue.module';
import { AiJob, type AiJobData } from '../queues';
import { contextHash, loadTicketContext, type AiKind } from './ticket-context';

type OutputRow = typeof aiOutputs.$inferSelect;

const AI_REQUESTS_PER_MINUTE = 20;

export function toOutputDto(row: OutputRow, currentHash?: string) {
  const meta = (row.meta ?? {}) as { confidence?: string };
  return {
    id: row.id,
    kind: row.kind,
    content: row.content,
    ...(row.kind === 'summary' ? { bullets: row.content.split('\n').filter(Boolean) } : {}),
    sources: (row.sources ?? []) as { articleId: string; title: string; score: number }[],
    ...(meta.confidence ? { confidence: meta.confidence } : {}),
    model: row.model,
    tokensUsed: row.tokensUsed,
    stale: currentHash !== undefined && row.inputHash !== currentHash,
    createdAt: row.createdAt,
  };
}

/** API side of the AI assistant: cache lookups, job queueing, job status, budgets. */
@Injectable()
export class AssistService {
  private readonly dailyBudget: number;

  constructor(
    private readonly dbs: DbService,
    private readonly ai: AiRouter,
    @Inject(AI_QUEUE_TOKEN) private readonly queue: Queue<AiJobData>,
    private readonly rateLimit: RateLimitService,
    config: ConfigService,
  ) {
    this.dailyBudget = config.get<number>('AI_DAILY_TOKEN_BUDGET') ?? 200_000;
  }

  /**
   * Returns a cached result when the ticket hasn't changed since it was generated;
   * otherwise queues a job for the worker and returns its id.
   */
  async request(actor: JwtClaims, ticketId: string, kind: AiKind, regenerate: boolean) {
    await this.rateLimit.consume(`ai:${actor.sub}`, AI_REQUESTS_PER_MINUTE, 60);

    const model = await this.ai.currentChatModel();
    const { hash, cached } = await this.dbs.withTenant(actor.tenantId, async (tx) => {
      const ctx = await loadTicketContext(tx, ticketId);
      if (!ctx) throw new NotFoundException('Ticket not found');
      // While OpenAI is unavailable this is the offline model, so offline results are reused;
      // once OpenAI is back the hash changes and the next request upgrades to a GPT result.
      const h = contextHash(ctx, kind, model);
      const [row] = await tx
        .select()
        .from(aiOutputs)
        .where(and(eq(aiOutputs.ticketId, ticketId), eq(aiOutputs.kind, kind), eq(aiOutputs.inputHash, h)))
        .orderBy(desc(aiOutputs.createdAt))
        .limit(1);
      return { hash: h, cached: row };
    });

    if (cached && !regenerate) return { status: 'done' as const, output: toOutputDto(cached, hash) };

    await this.checkBudget(actor.tenantId);

    // Same ticket state -> same job id, so double clicks don't queue duplicate work.
    const jobId = regenerate ? `${kind}-${ticketId}-${Date.now()}` : `${kind}-${ticketId}-${hash.slice(0, 16)}`;
    const existing = await this.queue.getJob(jobId);
    if (existing && ((await existing.isFailed()) || (await existing.isCompleted()))) await existing.remove();
    const job = await this.queue.add(
      kind === 'summary' ? AiJob.SummarizeTicket : AiJob.SuggestReply,
      { tenantId: actor.tenantId, ticketId, requestedBy: actor.sub },
      { jobId },
    );
    return { status: 'queued' as const, jobId: job.id! };
  }

  async jobStatus(actor: JwtClaims, jobId: string) {
    const job = await this.queue.getJob(jobId);
    // Another company's job is indistinguishable from a missing one.
    if (!job || job.data.tenantId !== actor.tenantId) throw new NotFoundException('Job not found');
    const state = await job.getState();
    if (state === 'completed') {
      const outputId = (job.returnvalue as { outputId?: string } | undefined)?.outputId;
      const output = outputId
        ? await this.dbs.withTenant(actor.tenantId, (tx) => this.loadOutput(tx, outputId))
        : undefined;
      return { jobId, state, output };
    }
    if (state === 'failed') {
      return { jobId, state, error: 'The assistant could not generate a result. Please try again.' };
    }
    return { jobId, state };
  }

  /** Latest summary and reply for a ticket, flagged stale if the ticket changed since. */
  latest(actor: JwtClaims, ticketId: string) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const ctx = await loadTicketContext(tx, ticketId);
      if (!ctx) throw new NotFoundException('Ticket not found');
      const result: Record<AiKind, ReturnType<typeof toOutputDto> | null> = { summary: null, reply: null };
      for (const kind of ['summary', 'reply'] as const) {
        const [row] = await tx
          .select()
          .from(aiOutputs)
          .where(and(eq(aiOutputs.ticketId, ticketId), eq(aiOutputs.kind, kind)))
          .orderBy(desc(aiOutputs.createdAt))
          .limit(1);
        // Stale = the ticket changed since (compared with the model that produced the output).
        result[kind] = row ? toOutputDto(row, contextHash(ctx, kind, row.model)) : null;
      }
      return result;
    });
  }

  private async loadOutput(tx: Db, id: string) {
    const [row] = await tx.select().from(aiOutputs).where(eq(aiOutputs.id, id)).limit(1);
    return row ? toOutputDto(row) : undefined;
  }

  private async checkBudget(tenantId: string) {
    const [{ used }] = await this.dbs.withTenant(tenantId, (tx) =>
      tx
        .select({ used: sql<number>`coalesce(sum(${aiOutputs.tokensUsed}), 0)::int` })
        .from(aiOutputs)
        .where(gte(aiOutputs.createdAt, sql`date_trunc('day', now())`)),
    );
    if (used >= this.dailyBudget) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'AI_BUDGET_EXCEEDED',
          message: "Your company has used today's AI allowance. It resets at midnight (UTC).",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
