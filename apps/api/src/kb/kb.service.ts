import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { JwtClaims } from '@supportdesk/shared';
import { Queue } from 'bullmq';
import { and, desc, eq, ilike, sql, type SQL } from 'drizzle-orm';
import { Db, DbService } from '../db/db.service';
import { kbArticles, kbChunks, users } from '../db/schema';
import { AI_QUEUE_TOKEN } from '../queue/queue.module';
import { AiJob, type AiJobData } from '../queues';
import { KbSearchService } from './kb-search.service';
import type {
  CreateArticleInput,
  ListArticlesQuery,
  SearchInput,
  UpdateArticleInput,
} from './kb.dto';

const isStaff = (a: JwtClaims) => a.role === 'admin' || a.role === 'agent';
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

type ArticleRow = typeof kbArticles.$inferSelect;

@Injectable()
export class KbService {
  private readonly logger = new Logger(KbService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly searcher: KbSearchService,
    @Inject(AI_QUEUE_TOKEN) private readonly queue: Queue<AiJobData>,
  ) {}

  list(actor: JwtClaims, q: ListArticlesQuery) {
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      const conds: SQL[] = [];
      // Customers only see published articles.
      if (!isStaff(actor)) conds.push(eq(kbArticles.status, 'published'));
      else if (q.status) conds.push(eq(kbArticles.status, q.status));
      if (q.q) conds.push(ilike(kbArticles.title, `%${escapeLike(q.q)}%`));
      const where = and(...conds);

      const items = await tx
        .select({
          id: kbArticles.id,
          title: kbArticles.title,
          status: kbArticles.status,
          embeddingStatus: kbArticles.embeddingStatus,
          authorName: users.name,
          updatedAt: kbArticles.updatedAt,
        })
        .from(kbArticles)
        .leftJoin(users, eq(users.id, kbArticles.authorId))
        .where(where)
        .orderBy(desc(kbArticles.updatedAt), desc(kbArticles.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);
      const [{ total }] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(kbArticles)
        .where(where);
      return { items, page: q.page, pageSize: q.pageSize, total };
    });
  }

  get(actor: JwtClaims, id: string) {
    return this.dbs.withTenant(actor.tenantId, (tx) => this.loadDetail(tx, actor, id));
  }

  async create(actor: JwtClaims, input: CreateArticleInput) {
    if (input.status === 'published' && actor.role !== 'admin') {
      throw new ForbiddenException('Only admins can publish articles');
    }
    const article = await this.dbs.withTenant(actor.tenantId, async (tx) => {
      const [row] = await tx
        .insert(kbArticles)
        .values({
          tenantId: actor.tenantId,
          title: input.title,
          body: input.body,
          status: input.status,
          authorId: actor.sub,
          embeddingStatus: input.status === 'published' ? 'pending' : 'none',
        })
        .returning();
      return row;
    });
    await this.enqueueIfPublished(actor, article);
    return this.get(actor, article.id);
  }

  async update(actor: JwtClaims, id: string, input: UpdateArticleInput) {
    const article = await this.dbs.withTenant(actor.tenantId, async (tx) => {
      const before = await this.loadRow(tx, actor, id);
      if (actor.role !== 'admin' && (before.status === 'published' || input.status === 'published')) {
        throw new ForbiddenException('Only admins can publish or edit published articles');
      }
      const willBePublished = (input.status ?? before.status) === 'published';
      const [row] = await tx
        .update(kbArticles)
        .set({
          ...input,
          updatedAt: new Date(),
          embeddingStatus: willBePublished ? 'pending' : 'none',
          embeddingError: null,
        })
        .where(eq(kbArticles.id, id))
        .returning();
      // Unpublished: drop its vectors right away so it disappears from search.
      if (!willBePublished) await tx.delete(kbChunks).where(eq(kbChunks.articleId, id));
      return row;
    });
    await this.enqueueIfPublished(actor, article);
    return this.get(actor, id);
  }

  remove(actor: JwtClaims, id: string) {
    // Chunks are removed by ON DELETE CASCADE.
    return this.dbs.withTenant(actor.tenantId, async (tx) => {
      await this.loadRow(tx, actor, id);
      await tx.delete(kbArticles).where(eq(kbArticles.id, id));
    });
  }

  /** Re-embeds every published article, e.g. after switching LLM provider or model. */
  async reindex(actor: JwtClaims) {
    const articles = await this.dbs.withTenant(actor.tenantId, (tx) =>
      tx
        .update(kbArticles)
        .set({ embeddingStatus: 'pending', embeddingError: null })
        .where(eq(kbArticles.status, 'published'))
        .returning(),
    );
    for (const a of articles) await this.enqueueIfPublished(actor, a);
    return { queued: articles.length };
  }

  /**
   * Semantic search: embeds the query and returns the closest published passages
   * (one hit per article, best passage first). Always scoped to the caller's company by RLS.
   */
  search(actor: JwtClaims, input: SearchInput) {
    return this.searcher.search(actor.tenantId, input.query, input.limit, input.minScore);
  }

  // ---- helpers ----

  private async enqueueIfPublished(actor: JwtClaims, article: ArticleRow) {
    if (article.status !== 'published') return;
    try {
      await this.queue.add(AiJob.EmbedArticle, {
        tenantId: actor.tenantId,
        articleId: article.id,
        version: article.updatedAt.toISOString(),
        requestedBy: actor.sub,
      });
    } catch (err) {
      // The article stays "pending"; POST /kb/reindex will retry.
      this.logger.error(`could not queue embedding for ${article.id}: ${(err as Error).message}`);
    }
  }

  private async loadRow(tx: Db, actor: JwtClaims, id: string) {
    const [row] = await tx.select().from(kbArticles).where(eq(kbArticles.id, id)).limit(1);
    if (!row || (!isStaff(actor) && row.status !== 'published')) {
      throw new NotFoundException('Article not found');
    }
    return row;
  }

  private async loadDetail(tx: Db, actor: JwtClaims, id: string) {
    const row = await this.loadRow(tx, actor, id);
    const [author] = row.authorId
      ? await tx.select({ name: users.name }).from(users).where(eq(users.id, row.authorId))
      : [];
    const [{ chunkCount }] = await tx
      .select({ chunkCount: sql<number>`count(*)::int` })
      .from(kbChunks)
      .where(eq(kbChunks.articleId, id));
    return {
      id: row.id,
      title: row.title,
      body: row.body,
      status: row.status,
      embeddingStatus: row.embeddingStatus,
      /** e.g. openai:text-embedding-3-small:1536, or mock:... when indexed offline. */
      embeddingModel: isStaff(actor) ? row.embeddingModel : null,
      embeddingError: isStaff(actor) ? row.embeddingError : null,
      authorName: author?.name ?? null,
      chunkCount,
      updatedAt: row.updatedAt,
    };
  }
}
