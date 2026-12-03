-- SupportDesk AI: initial schema with tenant isolation (RLS) and pgvector.
-- Runs as the database owner via src/db/migrate.ts; the app connects as app_user.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE user_role AS ENUM ('admin', 'agent', 'customer');
CREATE TYPE ticket_status AS ENUM ('open', 'in_progress', 'waiting_on_customer', 'resolved', 'closed');
CREATE TYPE ticket_priority AS ENUM ('low', 'medium', 'high', 'urgent');
CREATE TYPE kb_status AS ENUM ('draft', 'published');
CREATE TYPE ai_output_kind AS ENUM ('summary', 'reply');

-- Tenants: the company. Not under RLS (looked up by slug at login).
CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  slug        text NOT NULL UNIQUE,
  plan        text NOT NULL DEFAULT 'free',
  ticket_seq  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email          text NOT NULL,
  password_hash  text NOT NULL,
  name           text NOT NULL,
  role           user_role NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  family_id   uuid NOT NULL,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tickets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number       integer NOT NULL DEFAULT 0,
  title        text NOT NULL,
  description  text NOT NULL,
  status       ticket_status NOT NULL DEFAULT 'open',
  priority     ticket_priority NOT NULL DEFAULT 'medium',
  category     text,
  created_by   uuid NOT NULL REFERENCES users(id),
  assignee_id  uuid REFERENCES users(id),
  due_at       timestamptz,
  search_tsv   tsvector GENERATED ALWAYS AS (
                 setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                 setweight(to_tsvector('english', coalesce(description, '')), 'B')
               ) STORED,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number)
);

CREATE TABLE ticket_comments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ticket_id    uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id    uuid NOT NULL REFERENCES users(id),
  body         text NOT NULL,
  is_internal  boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ticket_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ticket_id   uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES users(id),
  type        text NOT NULL,
  old_value   text,
  new_value   text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tags (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  UNIQUE (tenant_id, name)
);

CREATE TABLE ticket_tags (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ticket_id  uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  tag_id     uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (ticket_id, tag_id)
);

CREATE TABLE kb_articles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title       text NOT NULL,
  body        text NOT NULL,
  status      kb_status NOT NULL DEFAULT 'draft',
  author_id   uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kb_chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  article_id   uuid NOT NULL REFERENCES kb_articles(id) ON DELETE CASCADE,
  chunk_index  integer NOT NULL,
  content      text NOT NULL,
  token_count  integer NOT NULL,
  embedding    vector(1536) NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_outputs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ticket_id    uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  kind         ai_output_kind NOT NULL,
  content      text NOT NULL,
  sources      jsonb NOT NULL DEFAULT '[]'::jsonb,
  input_hash   text NOT NULL,
  model        text NOT NULL,
  tokens_used  integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_users_tenant ON users (tenant_id);
CREATE INDEX idx_tickets_filters ON tickets (tenant_id, status, priority, assignee_id);
CREATE INDEX idx_tickets_created ON tickets (tenant_id, created_at DESC);
CREATE INDEX idx_tickets_search ON tickets USING gin (search_tsv);
CREATE INDEX idx_comments_ticket ON ticket_comments (ticket_id, created_at);
CREATE INDEX idx_events_ticket ON ticket_events (ticket_id, created_at);
CREATE INDEX idx_kb_articles_tenant ON kb_articles (tenant_id, status);
CREATE INDEX idx_kb_chunks_tenant ON kb_chunks (tenant_id, article_id);
CREATE INDEX idx_kb_chunks_embedding ON kb_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX idx_ai_outputs_ticket ON ai_outputs (ticket_id, kind, created_at DESC);

-- Per-tenant ticket numbers (TCK-1, TCK-2, ...). SECURITY DEFINER so app_user
-- can bump the counter without broad rights on tenants.
CREATE FUNCTION next_ticket_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE tenants SET ticket_seq = ticket_seq + 1
  WHERE id = NEW.tenant_id
  RETURNING ticket_seq INTO NEW.number;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_ticket_number
BEFORE INSERT ON tickets
FOR EACH ROW EXECUTE FUNCTION next_ticket_number();

-- Row-Level Security: every tenant-owned table only shows rows whose tenant_id
-- matches the transaction setting app.tenant_id (set by DbService.withTenant).
-- NULLIF handles the empty string Postgres leaves after a SET LOCAL ends, so an
-- unset tenant matches nothing instead of raising an error.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'refresh_tokens', 'tickets', 'ticket_comments', 'ticket_events',
    'tags', 'ticket_tags', 'kb_articles', 'kb_chunks', 'ai_outputs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)
         WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END;
$$;

-- Privileges for the application role (created by migrate.ts before this file runs).
GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
REVOKE ALL ON schema_migrations FROM app_user;
