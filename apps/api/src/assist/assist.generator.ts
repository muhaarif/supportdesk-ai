import { Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AiRouter } from '../ai/ai-router';
import { DbService } from '../db/db.service';
import { aiOutputs, users } from '../db/schema';
import { KbSearchService } from '../kb/kb-search.service';
import { fallbackReply, fallbackSummary } from './fallback-assistant';
import {
  parseJson,
  REPLY_SYSTEM,
  replyPrompt,
  ReplyOutput,
  SUMMARY_SYSTEM,
  summaryPrompt,
  SummaryOutput,
  type Passage,
} from './prompts';
import { contextHash, loadTicketContext, type AiKind, type TicketContext } from './ticket-context';

/** The offline rule-based assistant's model label. */
const FALLBACK_CHAT_MODEL = 'mock:extractive-v1';

interface Generated {
  content: string;
  sources: { articleId: string; title: string; score: number }[];
  meta: Record<string, unknown>;
  tokensUsed: number;
  model: string;
}

/**
 * Runs in the worker: builds the prompt, calls OpenAI through the router, and falls back to
 * the rule-based assistant when OpenAI is unavailable or fails. Stores the output.
 */
@Injectable()
export class AssistGenerator {
  private readonly logger = new Logger(AssistGenerator.name);

  constructor(
    private readonly dbs: DbService,
    private readonly kbSearch: KbSearchService,
    private readonly ai: AiRouter,
  ) {}

  async generate(tenantId: string, ticketId: string, kind: AiKind, requestedBy: string) {
    const { ctx, agentName } = await this.dbs.withTenant(tenantId, async (tx) => {
      const c = await loadTicketContext(tx, ticketId);
      const [agent] = await tx.select({ name: users.name }).from(users).where(eq(users.id, requestedBy));
      return { ctx: c, agentName: agent?.name ?? 'The support team' };
    });
    if (!ctx) throw new Error('ticket not found');

    const result = kind === 'summary' ? await this.summarize(ctx) : await this.reply(tenantId, ctx, agentName);
    // Hash with the model that actually produced it, so cache checks line up.
    const hash = contextHash(ctx, kind, result.model);

    const [row] = await this.dbs.withTenant(tenantId, (tx) =>
      tx
        .insert(aiOutputs)
        .values({
          tenantId,
          ticketId,
          kind,
          content: result.content,
          sources: result.sources,
          meta: result.meta,
          inputHash: hash,
          model: result.model,
          tokensUsed: result.tokensUsed,
        })
        .returning({ id: aiOutputs.id }),
    );
    this.logger.log(`${kind} for ${ctx.key} (${result.model}, ${result.tokensUsed} tokens)`);
    return { outputId: row.id };
  }

  private async summarize(ctx: TicketContext): Promise<Generated> {
    const res = await this.ai.chat({ system: SUMMARY_SYSTEM, user: summaryPrompt(ctx), json: true, maxTokens: 400 });
    if (res) {
      try {
        const { bullets } = parseJson(SummaryOutput, res.content);
        return {
          content: bullets.map((b) => b.replace(/\n/g, ' ').trim()).join('\n'),
          sources: [],
          meta: {},
          tokensUsed: res.tokensUsed,
          model: res.model,
        };
      } catch (err) {
        this.logger.warn(`unusable summary from ${res.model} (${(err as Error).message}); using fallback`);
      }
    }
    return { content: fallbackSummary(ctx).join('\n'), sources: [], meta: {}, tokensUsed: res?.tokensUsed ?? 0, model: FALLBACK_CHAT_MODEL };
  }

  private async reply(tenantId: string, ctx: TicketContext, agentName: string): Promise<Generated> {
    // Ground the draft in the company's own articles: search with the customer's words.
    const lastCustomer = [...ctx.messages].reverse().find((m) => !m.isInternal && m.authorRole === 'customer');
    const query = [ctx.title, ctx.description, lastCustomer?.body].filter(Boolean).join('\n').slice(0, 2000);
    const passages: Passage[] = await this.kbSearch.search(tenantId, query, 3, undefined, 1200);

    let draft: { reply: string; usedSources: number[]; confidence: 'high' | 'medium' | 'low' } | null = null;
    let model = FALLBACK_CHAT_MODEL;
    let tokensUsed = 0;
    const res = await this.ai.chat({
      system: REPLY_SYSTEM,
      user: replyPrompt(ctx, passages, agentName),
      json: true,
      maxTokens: 700,
    });
    if (res) {
      tokensUsed = res.tokensUsed;
      try {
        draft = parseJson(ReplyOutput, res.content);
        model = res.model;
      } catch (err) {
        this.logger.warn(`unusable reply from ${res.model} (${(err as Error).message}); using fallback`);
      }
    }
    draft ??= fallbackReply(ctx, passages, agentName);

    const used = draft.usedSources.map((n) => passages[n - 1]).filter((p): p is Passage => !!p);
    return {
      content: draft.reply.trim(),
      sources: used.map((p) => ({ articleId: p.articleId, title: p.title, score: p.score })),
      meta: { confidence: draft.confidence },
      tokensUsed,
      model,
    };
  }
}
