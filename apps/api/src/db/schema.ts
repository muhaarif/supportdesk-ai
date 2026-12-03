import {
  boolean,
  customType,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

// Mirrors migrations/0001_init.sql. The SQL file is the source of truth for
// RLS policies, triggers and indexes; this file gives typed queries.

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' });

export const userRole = pgEnum('user_role', ['admin', 'agent', 'customer']);
export const ticketStatus = pgEnum('ticket_status', [
  'open',
  'in_progress',
  'waiting_on_customer',
  'resolved',
  'closed',
]);
export const ticketPriority = pgEnum('ticket_priority', ['low', 'medium', 'high', 'urgent']);
export const kbStatus = pgEnum('kb_status', ['draft', 'published']);
export const aiOutputKind = pgEnum('ai_output_kind', ['summary', 'reply']);
export const embeddingStatus = pgEnum('embedding_status', ['none', 'pending', 'ready', 'failed']);

export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  plan: text('plan').notNull().default('free'),
  ticketSeq: integer('ticket_seq').notNull().default(0),
  createdAt: createdAt(),
});

export const users = pgTable(
  'users',
  {
    id: id(),
    tenantId: tenantId(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    role: userRole('role').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.tenantId, t.email)],
);

export const refreshTokens = pgTable('refresh_tokens', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  familyId: uuid('family_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const tickets = pgTable(
  'tickets',
  {
    id: id(),
    tenantId: tenantId(),
    /** Per-tenant sequence, set by the trg_ticket_number trigger. */
    number: integer('number').notNull().default(0),
    title: text('title').notNull(),
    description: text('description').notNull(),
    status: ticketStatus('status').notNull().default('open'),
    priority: ticketPriority('priority').notNull().default('medium'),
    category: text('category'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    assigneeId: uuid('assignee_id').references(() => users.id),
    dueAt: timestamp('due_at', { withTimezone: true }),
    /** Generated column; never written by the app. */
    searchTsv: tsvector('search_tsv'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.tenantId, t.number)],
);

export const ticketComments = pgTable('ticket_comments', {
  id: id(),
  tenantId: tenantId(),
  ticketId: uuid('ticket_id')
    .notNull()
    .references(() => tickets.id, { onDelete: 'cascade' }),
  authorId: uuid('author_id')
    .notNull()
    .references(() => users.id),
  body: text('body').notNull(),
  isInternal: boolean('is_internal').notNull().default(false),
  createdAt: createdAt(),
});

export const ticketEvents = pgTable('ticket_events', {
  id: id(),
  tenantId: tenantId(),
  ticketId: uuid('ticket_id')
    .notNull()
    .references(() => tickets.id, { onDelete: 'cascade' }),
  actorId: uuid('actor_id').references(() => users.id),
  type: text('type').notNull(),
  oldValue: text('old_value'),
  newValue: text('new_value'),
  createdAt: createdAt(),
});

export const tags = pgTable(
  'tags',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
  },
  (t) => [unique().on(t.tenantId, t.name)],
);

export const ticketTags = pgTable(
  'ticket_tags',
  {
    tenantId: tenantId(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.tagId] })],
);

export const kbArticles = pgTable('kb_articles', {
  id: id(),
  tenantId: tenantId(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  status: kbStatus('status').notNull().default('draft'),
  authorId: uuid('author_id').references(() => users.id),
  /** none (draft) -> pending (queued) -> ready | failed. Set by the worker. */
  embeddingStatus: embeddingStatus('embedding_status').notNull().default('none'),
  embeddingModel: text('embedding_model'),
  embeddingError: text('embedding_error'),
  embeddedAt: timestamp('embedded_at', { withTimezone: true }),
  createdAt: createdAt(),
  /** Changed only by content/status edits (never by the worker); used as the job version. */
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const kbChunks = pgTable('kb_chunks', {
  id: id(),
  tenantId: tenantId(),
  articleId: uuid('article_id')
    .notNull()
    .references(() => kbArticles.id, { onDelete: 'cascade' }),
  chunkIndex: integer('chunk_index').notNull(),
  content: text('content').notNull(),
  tokenCount: integer('token_count').notNull(),
  embedding: vector('embedding', { dimensions: 1536 }).notNull(),
  createdAt: createdAt(),
});

export const aiOutputs = pgTable('ai_outputs', {
  id: id(),
  tenantId: tenantId(),
  ticketId: uuid('ticket_id')
    .notNull()
    .references(() => tickets.id, { onDelete: 'cascade' }),
  kind: aiOutputKind('kind').notNull(),
  content: text('content').notNull(),
  sources: jsonb('sources').notNull().default([]),
  inputHash: text('input_hash').notNull(),
  model: text('model').notNull(),
  tokensUsed: integer('tokens_used').notNull().default(0),
  /** e.g. { confidence: 'medium' } for replies. */
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});
