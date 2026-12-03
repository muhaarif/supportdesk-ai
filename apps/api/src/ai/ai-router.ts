import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import type { ChatRequest, ChatResult, LlmProvider } from './llm-provider';

export const PRIMARY_LLM = Symbol('PRIMARY_LLM');
export const FALLBACK_LLM = Symbol('FALLBACK_LLM');

/** Shared by the API and the worker, so both switch to offline (and back) together. */
export const PAUSE_KEY = 'ai:primary:paused';

/** How long to stop calling OpenAI after a failure before trying again. */
const AUTH_OR_QUOTA_PAUSE_MS = 5 * 60_000; // 401/403/429: no credit, bad key, rate limit
const OTHER_PAUSE_MS = 30_000; // network errors, 5xx

export interface EmbedResult {
  vectors: number[][];
  /** The model that actually produced the vectors (stored with them). */
  model: string;
}

/**
 * Sends AI work to the primary provider (OpenAI) and falls back to the offline stand-in
 * when it fails: no credit, invalid key, rate limit, outage. After a failure OpenAI is
 * skipped for a few minutes (a simple circuit breaker), then tried again automatically.
 */
@Injectable()
export class AiRouter {
  private readonly logger = new Logger(AiRouter.name);

  constructor(
    @Inject(PRIMARY_LLM) private readonly primary: LlmProvider | null,
    @Inject(FALLBACK_LLM) private readonly fallback: LlmProvider,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** True when OpenAI is configured and not paused after a recent failure (in any process). */
  async primaryAvailable(): Promise<boolean> {
    if (!this.primary) return false;
    try {
      return (await this.redis.exists(PAUSE_KEY)) === 0;
    } catch {
      return true; // Redis hiccup: just try OpenAI; a failure still falls back.
    }
  }

  /** Model label a new summary/reply would get right now (part of the cache key). */
  async currentChatModel(): Promise<string> {
    return this.primary?.chat && (await this.primaryAvailable()) ? this.primary.chatModel : this.fallback.chatModel;
  }

  /** Every embedding model the app can query, best first. */
  knownEmbeddingModels(): string[] {
    return [this.primary?.embeddingModel, this.fallback.embeddingModel].filter((m): m is string => !!m);
  }

  /** Similarity cut-off for a model, or null if the model is unknown (e.g. retired). */
  minScoreFor(model: string): number | null {
    if (this.primary && model === this.primary.embeddingModel) return this.primary.defaultMinScore;
    if (model === this.fallback.embeddingModel) return this.fallback.defaultMinScore;
    return null;
  }

  isFallbackModel(model: string): boolean {
    return model === this.fallback.embeddingModel || model === this.fallback.chatModel;
  }

  /** Embeds documents with OpenAI if possible, otherwise offline. */
  async embedDocuments(texts: string[]): Promise<EmbedResult> {
    if (await this.primaryAvailable()) {
      try {
        return { vectors: await this.primary!.embed(texts), model: this.primary!.embeddingModel };
      } catch (err) {
        await this.pause(err);
      }
    }
    return { vectors: await this.fallback.embed(texts), model: this.fallback.embeddingModel };
  }

  /**
   * Embeds a search query in a specific model's vector space (it must match the vectors it
   * is compared with). Returns null when that model can't be reached right now.
   */
  async embedQuery(text: string, model: string): Promise<number[] | null> {
    if (model === this.fallback.embeddingModel) return (await this.fallback.embed([text]))[0];
    if (this.primary && model === this.primary.embeddingModel && (await this.primaryAvailable())) {
      try {
        return (await this.primary.embed([text]))[0];
      } catch (err) {
        await this.pause(err);
      }
    }
    return null;
  }

  /**
   * Text generation with OpenAI. Returns null when it isn't available or fails, so the
   * caller uses the rule-based fallback assistant instead.
   */
  async chat(req: ChatRequest): Promise<(ChatResult & { model: string }) | null> {
    if (!this.primary?.chat || !(await this.primaryAvailable())) return null;
    try {
      return { ...(await this.primary.chat(req)), model: this.primary.chatModel };
    } catch (err) {
      await this.pause(err);
      return null;
    }
  }

  private async pause(err: unknown): Promise<void> {
    const message = (err as Error)?.message ?? String(err);
    const long = /\((401|403|429)\)/.test(message);
    const ms = long ? AUTH_OR_QUOTA_PAUSE_MS : OTHER_PAUSE_MS;
    await this.redis.set(PAUSE_KEY, message.slice(0, 200), 'PX', ms).catch(() => undefined);
    this.logger.warn(`${message}; using the offline stand-in for the next ${Math.round(ms / 1000)} s`);
  }
}
