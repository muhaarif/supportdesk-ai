-- Track each article's indexing state and which embedding model produced its vectors.
CREATE TYPE embedding_status AS ENUM ('none', 'pending', 'ready', 'failed');

ALTER TABLE kb_articles
  ADD COLUMN embedding_status embedding_status NOT NULL DEFAULT 'none',
  ADD COLUMN embedding_model  text,
  ADD COLUMN embedding_error  text,
  ADD COLUMN embedded_at      timestamptz;

CREATE INDEX idx_kb_articles_title_trgm ON kb_articles USING gin (title gin_trgm_ops);
