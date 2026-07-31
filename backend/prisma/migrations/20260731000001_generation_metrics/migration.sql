-- AlterTable: per-generation outcome + node-level stats for generation-quality
-- observability. `status` already exists (started/completed/failed/cancelled;
-- 'budget_exhausted' is written by the agent processor for budget-capped runs).
ALTER TABLE "project_generations"
    ADD COLUMN IF NOT EXISTS "retry_count" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "node_stats" JSONB,
    ADD COLUMN IF NOT EXISTS "duration_ms" BIGINT,
    ADD COLUMN IF NOT EXISTS "models_used" TEXT[];
