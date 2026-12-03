import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';

export const GenerateSchema = z
  .object({ regenerate: z.boolean().default(false) })
  .default({ regenerate: false });
export type GenerateInput = z.infer<typeof GenerateSchema>;

export class GenerateDto {
  @ApiPropertyOptional({ default: false, description: 'Ignore the cached result and generate again' })
  regenerate?: boolean;
}

export class AiSourceDto {
  @ApiProperty() articleId!: string;
  @ApiProperty() title!: string;
  @ApiProperty() score!: number;
}

export class AiOutputDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['summary', 'reply'] }) kind!: string;
  @ApiProperty({ description: 'Summary bullets (one per line) or the reply draft' }) content!: string;
  @ApiPropertyOptional({ type: [String], description: 'Summary only' }) bullets?: string[];
  @ApiProperty({ type: [AiSourceDto], description: 'Knowledge-base articles the reply relied on' })
  sources!: AiSourceDto[];
  @ApiPropertyOptional({ enum: ['high', 'medium', 'low'], description: 'Reply only' }) confidence?: string;
  @ApiProperty({ example: 'openai:gpt-4o-mini' }) model!: string;
  @ApiProperty() tokensUsed!: number;
  @ApiProperty({ description: 'True when the ticket changed after this was generated' }) stale!: boolean;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
}

export class AiRequestResultDto {
  @ApiProperty({ enum: ['done', 'queued'] }) status!: string;
  @ApiPropertyOptional({ description: 'Poll GET /ai/jobs/{jobId} when queued' }) jobId?: string;
  @ApiPropertyOptional({ type: AiOutputDto }) output?: AiOutputDto;
}

export class AiJobDto {
  @ApiProperty() jobId!: string;
  @ApiProperty({ enum: ['waiting', 'active', 'delayed', 'completed', 'failed', 'unknown'] }) state!: string;
  @ApiPropertyOptional({ type: AiOutputDto }) output?: AiOutputDto;
  @ApiPropertyOptional() error?: string;
}

export class TicketAiDto {
  @ApiProperty({ type: AiOutputDto, nullable: true }) summary!: AiOutputDto | null;
  @ApiProperty({ type: AiOutputDto, nullable: true }) reply!: AiOutputDto | null;
}
