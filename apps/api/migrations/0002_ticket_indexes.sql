-- Indexes for the ticket list: "my tickets" for customers, "recently updated" sort,
-- and partial-title search (ILIKE '%...%') via trigram matching.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX idx_tickets_created_by ON tickets (tenant_id, created_by, created_at DESC);
CREATE INDEX idx_tickets_updated ON tickets (tenant_id, updated_at DESC);
CREATE INDEX idx_tickets_title_trgm ON tickets USING gin (title gin_trgm_ops);
