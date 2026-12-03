import { Injectable } from '@nestjs/common';
import { and, cosineDistance, eq, sql } from 'drizzle-orm';
import { AiRouter } from '../ai/ai-router';
import { DbService } from '../db/db.service';
import { kbArticles, kbChunks } from '../db/schema';

export interface SearchHit {
  articleId: string;
  title: string;
  snippet: string;
  /** Cosine similarity, 0-1, in the vector space the article was indexed with. */
  score: number;
}

/**
 * Vector search over a company's published knowledge base. Shared by the API (search box)
 * and the worker (grounding suggested replies).
 *
 * Articles may be indexed by different models (OpenAI, or the offline stand-in when OpenAI
 * was unavailable). Vectors are only ever compared within one model: the query is embedded
 * once per model in use, and results are merged by how far each clears its model's cut-off.
 */
@Injectable()
export class KbSearchService {
  constructor(
    private readonly dbs: DbService,
    private readonly ai: AiRouter,
  ) {}

  async search(
    tenantId: string,
    query: string,
    limit: number,
    minScore?: number,
    snippetChars = 300,
  ): Promise<SearchHit[]> {
    const models = await this.dbs.withTenant(tenantId, async (tx) =>
      (
        await tx
          .selectDistinct({ model: kbArticles.embeddingModel })
          .from(kbArticles)
          .where(and(eq(kbArticles.status, 'published'), eq(kbArticles.embeddingStatus, 'ready')))
      )
        .map((r) => r.model)
        .filter((m): m is string => !!m),
    );

    const candidates: (SearchHit & { rank: number })[] = [];
    for (const model of models) {
      const cutoff = minScore ?? this.ai.minScoreFor(model);
      if (cutoff === null) continue; // vectors from a retired model: needs a reindex
      const vector = await this.ai.embedQuery(query, model);
      if (!vector) continue; // that provider is unavailable right now

      const distance = cosineDistance(kbChunks.embedding, vector);
      const rows = await this.dbs.withTenant(tenantId, (tx) =>
        tx
          .select({
            articleId: kbChunks.articleId,
            title: kbArticles.title,
            content: kbChunks.content,
            score: sql<number>`1 - (${distance})`,
          })
          .from(kbChunks)
          .innerJoin(kbArticles, eq(kbArticles.id, kbChunks.articleId))
          .where(and(eq(kbArticles.status, 'published'), eq(kbArticles.embeddingModel, model)))
          .orderBy(distance)
          .limit(limit * 4),
      );
      for (const r of rows) {
        const score = Number(r.score);
        if (score < cutoff) continue;
        candidates.push({
          articleId: r.articleId,
          title: r.title,
          snippet: r.content.length > snippetChars ? `${r.content.slice(0, snippetChars - 3)}...` : r.content,
          score: Math.round(score * 1000) / 1000,
          // Scores from different models aren't comparable; rank by how far above the cut-off.
          rank: cutoff >= 1 ? score : (score - cutoff) / (1 - cutoff),
        });
      }
    }

    // One hit per article: its best passage.
    candidates.sort((a, b) => b.rank - a.rank);
    const seen = new Set<string>();
    const hits: SearchHit[] = [];
    for (const { rank: _rank, ...hit } of candidates) {
      if (seen.has(hit.articleId)) continue;
      seen.add(hit.articleId);
      hits.push(hit);
      if (hits.length === limit) break;
    }
    return hits;
  }
}
