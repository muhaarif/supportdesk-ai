# Database schema

PostgreSQL 16 with the `vector` (pgvector) and `pg_trgm` extensions. The SQL files in
`apps/api/migrations/` are the source of truth; `apps/api/src/db/schema.ts` mirrors them for
type-checked queries (Drizzle ORM).

## Entity-relationship diagram

```mermaid
erDiagram
  tenants ||--o{ users : "has"
  tenants ||--o{ tickets : "owns"
  tenants ||--o{ kb_articles : "owns"
  users ||--o{ refresh_tokens : "has sessions"
  users ||--o{ tickets : "creates (created_by)"
  users |o--o{ tickets : "assigned (assignee_id)"
  tickets ||--o{ ticket_comments : "has"
  tickets ||--o{ ticket_events : "history"
  tickets ||--o{ ticket_tags : "tagged"
  tags ||--o{ ticket_tags : "used in"
  tickets ||--o{ ai_outputs : "summaries / drafts"
  kb_articles ||--o{ kb_chunks : "split into"

  tenants {
    uuid id PK
    text name
    text slug UK "company ID used at login"
    text plan
    int ticket_seq "per-company ticket counter"
    timestamptz created_at
  }
  users {
    uuid id PK
    uuid tenant_id FK
    text email "unique per tenant"
    text password_hash "argon2id"
    text name
    user_role role "admin | agent | customer"
    bool is_active
  }
  refresh_tokens {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK
    text token_hash UK "SHA-256, never the token"
    uuid family_id "rotation family"
    timestamptz expires_at
    timestamptz revoked_at
  }
  tickets {
    uuid id PK
    uuid tenant_id FK
    int number "TCK-n, unique per tenant"
    text title
    text description
    ticket_status status
    ticket_priority priority
    text category
    uuid created_by FK
    uuid assignee_id FK
    timestamptz due_at
    tsvector search_tsv "generated"
    timestamptz created_at
    timestamptz updated_at
  }
  ticket_comments {
    uuid id PK
    uuid tenant_id FK
    uuid ticket_id FK
    uuid author_id FK
    text body
    bool is_internal "staff-only note"
  }
  ticket_events {
    uuid id PK
    uuid tenant_id FK
    uuid ticket_id FK
    uuid actor_id FK
    text type "created | status | assigned | priority | updated"
    text old_value
    text new_value
  }
  tags {
    uuid id PK
    uuid tenant_id FK
    text name
  }
  ticket_tags {
    uuid ticket_id PK
    uuid tag_id PK
    uuid tenant_id FK
  }
  kb_articles {
    uuid id PK
    uuid tenant_id FK
    text title
    text body
    kb_status status "draft | published"
    uuid author_id FK
    embedding_status embedding_status "none | pending | ready | failed"
    text embedding_model "which model made the vectors"
    text embedding_error
  }
  kb_chunks {
    uuid id PK
    uuid tenant_id FK
    uuid article_id FK
    int chunk_index
    text content
    int token_count
    vector embedding "vector(1536)"
  }
  ai_outputs {
    uuid id PK
    uuid tenant_id FK
    uuid ticket_id FK
    ai_output_kind kind "summary | reply"
    text content
    jsonb sources "cited articles"
    text input_hash "cache key"
    text model
    int tokens_used
    jsonb meta "e.g. confidence"
  }
```

Every table except `tenants` has `tenant_id … REFERENCES tenants ON DELETE CASCADE`, so deleting a
company removes all of its data. (`tags`/`ticket_tags` exist in the schema for labelling; the API
doesn't expose them yet.)

## Enums

| Enum | Values |
| --- | --- |
| `user_role` | `admin`, `agent`, `customer` |
| `ticket_status` | `open`, `in_progress`, `waiting_on_customer`, `resolved`, `closed` |
| `ticket_priority` | `low`, `medium`, `high`, `urgent` |
| `kb_status` | `draft`, `published` |
| `embedding_status` | `none`, `pending`, `ready`, `failed` |
| `ai_output_kind` | `summary`, `reply` |

## Tenant isolation (row-level security)

All 10 tenant-owned tables have RLS **enabled and forced**, each with this policy:

```sql
CREATE POLICY tenant_isolation ON <table>
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
```

- The API connects as `app_user` (`NOSUPERUSER NOBYPASSRLS`), created by the migration runner.
- `DbService.withTenant(tenantId, fn)` runs `fn` in a transaction after
  `SELECT set_config('app.tenant_id', $1, true)`; the setting disappears when the transaction ends.
- With no tenant set, every policy evaluates to false: queries see nothing and inserts are refused.
- `tenants` itself has no RLS (login looks companies up by slug before a tenant is known).

## Notable database features

| Feature | Where | Purpose |
| --- | --- | --- |
| `trg_ticket_number` trigger + `next_ticket_number()` (`SECURITY DEFINER`) | 0001 | Gives each company its own TCK-1, TCK-2 … sequence |
| `tickets.search_tsv` generated column + GIN index | 0001 | Full-text search (title weighted above description) |
| `idx_kb_chunks_embedding` HNSW `vector_cosine_ops` | 0001 | Fast nearest-neighbour search for the knowledge base |
| `idx_tickets_title_trgm`, `idx_kb_articles_title_trgm` (GIN `gin_trgm_ops`) | 0002, 0003 | Partial-title search (`ILIKE '%…%'`) |
| `idx_tickets_filters` (tenant, status, priority, assignee), `idx_tickets_created_by`, `idx_tickets_updated` | 0001, 0002 | Ticket list filters and sorts |
| `idx_ai_outputs_tenant_created` | 0004 | Daily AI token budget check |

## Migrations

| File | Contents |
| --- | --- |
| `0001_init.sql` | Extension, enums, all tables, indexes, ticket-number trigger, RLS policies, grants |
| `0002_ticket_indexes.sql` | `pg_trgm`, indexes for "my tickets", "recently updated" and partial-title search |
| `0003_kb_embedding_status.sql` | Indexing status and model columns on `kb_articles` |
| `0004_ai_outputs_meta.sql` | `meta` JSON on `ai_outputs`, budget index |

`apps/api/src/db/migrate.ts` (run by the `migrate` service) applies each file once, in order, in its
own transaction, recording it in `schema_migrations`.

## Inspecting the data

Start the optional tools with `docker compose --profile tools up -d`, then open pgAdmin at
http://localhost:5050. Use the "owner" connection (password = `POSTGRES_PASSWORD` in `.env`) to see
every company, or the `app_user` connection to see RLS in action:

```sql
SELECT set_config('app.tenant_id', (SELECT id::text FROM tenants WHERE slug = 'acme'), false);
SELECT count(*) FROM tickets;   -- only Acme's tickets
```

Run the same `count(*)` before the `set_config` line as `app_user` and it returns 0.
