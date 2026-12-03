import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';

const blankToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v);

export const KB_STATUSES = ['draft', 'published'] as const;
const KbStatusSchema = z.enum(KB_STATUSES);

export const CreateArticleSchema = z.object({
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(1).max(50_000),
  status: KbStatusSchema.default('draft'),
});
export type CreateArticleInput = z.infer<typeof CreateArticleSchema>;

export const UpdateArticleSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    body: z.string().trim().min(1).max(50_000).optional(),
    status: KbStatusSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export type UpdateArticleInput = z.infer<typeof UpdateArticleSchema>;

export const ListArticlesSchema = z.object({
  status: z.preprocess(blankToUndefined, KbStatusSchema.optional()),
  q: z.preprocess(blankToUndefined, z.string().trim().min(1).max(200).optional()),
  page: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).default(1)),
  pageSize: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(100).default(20)),
});
export type ListArticlesQuery = z.infer<typeof ListArticlesSchema>;

export const SearchSchema = z.object({
  query: z.string().trim().min(2).max(500),
  limit: z.number().int().min(1).max(10).default(5),
  /** Override the provider's similarity cut-off (0-1). */
  minScore: z.number().min(0).max(1).optional(),
});
export type SearchInput = z.infer<typeof SearchSchema>;

// ---- Swagger descriptions ----

export class CreateArticleDto {
  @ApiProperty({ example: 'How to reset your password' }) title!: string;
  @ApiProperty({ example: 'Open Settings > Security and choose "Reset password"...' }) body!: string;
  @ApiPropertyOptional({ enum: KB_STATUSES, default: 'draft', description: 'Only admins can publish' })
  status?: 'draft' | 'published';
}

export class UpdateArticleDto {
  @ApiPropertyOptional() title?: string;
  @ApiPropertyOptional() body?: string;
  @ApiPropertyOptional({ enum: KB_STATUSES }) status?: 'draft' | 'published';
}

export class SearchDto {
  @ApiProperty({ example: 'password reset email never arrives' }) query!: string;
  @ApiPropertyOptional({ default: 5, minimum: 1, maximum: 10 }) limit?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 1 }) minScore?: number;
}

export class ArticleSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: KB_STATUSES }) status!: string;
  @ApiProperty({ enum: ['none', 'pending', 'ready', 'failed'], description: 'Search indexing state' })
  embeddingStatus!: string;
  @ApiProperty({ nullable: true, type: String }) authorName!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: Date;
}

export class ArticleDto extends ArticleSummaryDto {
  @ApiProperty() body!: string;
  @ApiProperty() chunkCount!: number;
  @ApiProperty({ nullable: true, type: String }) embeddingError!: string | null;
}

export class ArticlePageDto {
  @ApiProperty({ type: [ArticleSummaryDto] }) items!: ArticleSummaryDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class SearchHitDto {
  @ApiProperty() articleId!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ description: 'Best-matching passage' }) snippet!: string;
  @ApiProperty({ description: 'Cosine similarity, 0-1' }) score!: number;
}
