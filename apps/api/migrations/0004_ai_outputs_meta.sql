-- Extra per-output details (e.g. reply confidence) and an index for the daily token budget.
ALTER TABLE ai_outputs ADD COLUMN meta jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX idx_ai_outputs_tenant_created ON ai_outputs (tenant_id, created_at);
