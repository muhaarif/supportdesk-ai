import { Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AiRouter } from '../ai/ai-router';
import { DbService } from '../db/db.service';
import { kbArticles, kbChunks } from '../db/schema';
import { chunkText } from './chunker';

export type IngestResult =
  | { status: 'indexed'; chunks: number }
  | { status: 'skipped'; reason: 'deleted' | 'stale' | 'unpublished' };

/** Runs in the worker: article -> chunks -> embeddings -> kb_chunks rows. */
@Injectable()
export class KbIngestService {
  private readonly logger = new Logger(KbIngestService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly ai: AiRouter,
  ) {}

  async embedArticle(tenantId: string, articleId: string, version?: string): Promise<IngestResult> {
    const [article] = await this.dbs.withTenant(tenantId, (tx) =>
      tx.select().from(kbArticles).where(eq(kbArticles.id, articleId)).limit(1),
    );
    if (!article) return { status: 'skipped', reason: 'deleted' };
    // A newer edit queued its own job; let that one do the work.
    if (version && article.updatedAt.toISOString() !== version) return { status: 'skipped', reason: 'stale' };
    if (article.status !== 'published') return { status: 'skipped', reason: 'unpublished' };

    const chunks = chunkText(article.body);
    let vectors: number[][];
    let model: string;
    try {
      // The title is prepended so every passage carries its topic. OpenAI if available,
      // otherwise the offline stand-in; the model used is stored with the article.
      ({ vectors, model } = await this.ai.embedDocuments(chunks.map((c) => `${article.title}\n\n${c.content}`)));
    } catch (err) {
      const message = (err as Error).message.slice(0, 500);
      await this.dbs.withTenant(tenantId, (tx) =>
        tx
          .update(kbArticles)
          .set({ embeddingStatus: 'failed', embeddingError: message })
          .where(eq(kbArticles.id, articleId)),
      );
      throw err; // BullMQ retries with backoff
    }

    return this.dbs.withTenant(tenantId, async (tx) => {
      // Lock the row and re-check, so a concurrent edit is never overwritten with old vectors.
      const [current] = await tx
        .select({ updatedAt: kbArticles.updatedAt, status: kbArticles.status })
        .from(kbArticles)
        .where(eq(kbArticles.id, articleId))
        .for('update');
      if (!current) return { status: 'skipped', reason: 'deleted' } as const;
      if (current.updatedAt.getTime() !== article.updatedAt.getTime()) {
        return { status: 'skipped', reason: 'stale' } as const;
      }

      await tx.delete(kbChunks).where(eq(kbChunks.articleId, articleId));
      if (chunks.length) {
        await tx.insert(kbChunks).values(
          chunks.map((c, i) => ({
            tenantId,
            articleId,
            chunkIndex: c.index,
            content: c.content,
            tokenCount: c.tokenCount,
            embedding: vectors[i],
          })),
        );
      }
      await tx
        .update(kbArticles)
        .set({
          embeddingStatus: 'ready',
          embeddingModel: model,
          embeddingError: null,
          embeddedAt: new Date(),
        })
        .where(eq(kbArticles.id, articleId));
      this.logger.log(`indexed article ${articleId}: ${chunks.length} chunk(s) with ${model}`);
      return { status: 'indexed', chunks: chunks.length } as const;
    });
  }
}
