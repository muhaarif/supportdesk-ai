import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TicketPrioritySchema,
  TicketStatusSchema,
  type TicketPriority,
  type TicketStatus,
} from '@supportdesk/shared';
import { z } from 'zod';

/** Treats '' (e.g. an empty filter box) as "not provided". */
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());

/** Accepts `a,b,c` or repeated query params and returns an array. */
const csv = <T extends z.ZodTypeAny>(item: T) =>
  optional(
    z.preprocess(
      (v) =>
        (Array.isArray(v) ? v : [v])
          .flatMap((s) => String(s).split(','))
          .map((s) => s.trim())
          .filter(Boolean),
      z.array(item).min(1),
    ),
  );

const category = z.string().trim().min(1).max(50);

export const CreateTicketSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(1).max(10_000),
  priority: TicketPrioritySchema.default('medium'),
  category: optional(category),
});
export type CreateTicketInput = z.infer<typeof CreateTicketSchema>;

export const UpdateTicketSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().min(1).max(10_000).optional(),
    priority: TicketPrioritySchema.optional(),
    category: category.nullable().optional(),
    dueAt: z.coerce.date().nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export type UpdateTicketInput = z.infer<typeof UpdateTicketSchema>;

export const ChangeStatusSchema = z.object({ status: TicketStatusSchema });
export const AssignSchema = z.object({ assigneeId: z.string().uuid().nullable() });

export const CreateCommentSchema = z.object({
  body: z.string().trim().min(1).max(10_000),
  isInternal: z.boolean().default(false),
});
export type CreateCommentInput = z.infer<typeof CreateCommentSchema>;

export const TICKET_SORTS = ['newest', 'oldest', 'updated', 'priority'] as const;

export const ListTicketsSchema = z.object({
  status: csv(TicketStatusSchema),
  priority: csv(TicketPrioritySchema),
  /** `me`, `unassigned` or a user id. */
  assignee: optional(z.union([z.literal('me'), z.literal('unassigned'), z.string().uuid()])),
  category: optional(category),
  /** Full-text search over title + description, also matches `TCK-12` or `12`. */
  q: optional(z.string().trim().min(1).max(200)),
  from: optional(z.coerce.date()),
  to: optional(z.coerce.date()),
  sort: optional(z.enum(TICKET_SORTS)).transform((v) => v ?? 'newest'),
  page: optional(z.coerce.number().int().min(1)).transform((v) => v ?? 1),
  pageSize: optional(z.coerce.number().int().min(1).max(100)).transform((v) => v ?? 20),
});
export type ListTicketsQuery = z.infer<typeof ListTicketsSchema>;

// ---- Swagger descriptions ----

export class CreateTicketDto {
  @ApiProperty({ example: 'Cannot reset my password' }) title!: string;
  @ApiProperty({ example: 'The reset email never arrives.' }) description!: string;
  @ApiPropertyOptional({ enum: TICKET_PRIORITIES, default: 'medium' }) priority?: TicketPriority;
  @ApiPropertyOptional({ example: 'account' }) category?: string;
}

export class UpdateTicketDto {
  @ApiPropertyOptional() title?: string;
  @ApiPropertyOptional() description?: string;
  @ApiPropertyOptional({ enum: TICKET_PRIORITIES }) priority?: TicketPriority;
  @ApiPropertyOptional({ nullable: true }) category?: string | null;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true }) dueAt?: string | null;
}

export class ChangeStatusDto {
  @ApiProperty({ enum: TICKET_STATUSES }) status!: TicketStatus;
}

export class AssignDto {
  @ApiProperty({ nullable: true, type: String, description: 'User id, or null to unassign' })
  assigneeId!: string | null;
}

export class CreateCommentDto {
  @ApiProperty({ example: 'Could you send a screenshot?' }) body!: string;
  @ApiPropertyOptional({ default: false, description: 'Internal note, hidden from customers (staff only)' })
  isInternal?: boolean;
}

export class UserRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class TicketSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
  @ApiProperty({ example: 'TCK-42' }) key!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: TICKET_STATUSES }) status!: TicketStatus;
  @ApiProperty({ enum: TICKET_PRIORITIES }) priority!: TicketPriority;
  @ApiProperty({ nullable: true, type: String }) category!: string | null;
  @ApiProperty({ type: UserRefDto }) createdBy!: UserRefDto;
  @ApiProperty({ type: UserRefDto, nullable: true }) assignee!: UserRefDto | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) dueAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt!: Date;
}

export class TicketPageDto {
  @ApiProperty({ type: [TicketSummaryDto] }) items!: TicketSummaryDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class CommentDto {
  @ApiProperty() id!: string;
  @ApiProperty() body!: string;
  @ApiProperty() isInternal!: boolean;
  @ApiProperty({ type: UserRefDto }) author!: UserRefDto & { role: string };
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
}

export class TicketEventDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'status', description: 'created | status | assigned | priority | updated' })
  type!: string;
  @ApiProperty({ nullable: true, type: String }) oldValue!: string | null;
  @ApiProperty({ nullable: true, type: String }) newValue!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true }) actor!: UserRefDto | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
}

export class TicketDetailDto extends TicketSummaryDto {
  @ApiProperty() description!: string;
  @ApiProperty({ type: [CommentDto] }) comments!: CommentDto[];
  @ApiProperty({ type: [TicketEventDto], description: 'Audit history (empty for customers)' })
  events!: TicketEventDto[];
}
