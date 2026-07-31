-- CreateTable: dead-letter store for agent jobs that exhausted all retry attempts
CREATE TABLE IF NOT EXISTS "agent_dead_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job_id" TEXT NOT NULL,
    "queue" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "error" TEXT NOT NULL,
    "stack" TEXT,
    "attempts_made" INTEGER NOT NULL,
    "failed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requeued_at" TIMESTAMPTZ(6),

    CONSTRAINT "agent_dead_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "idx_agent_dead_jobs_failed_at" ON "agent_dead_jobs" ("failed_at");

-- AlterTable: per-generation LLM token usage (prompt/completion/total)
ALTER TABLE "project_generations"
    ADD COLUMN IF NOT EXISTS "prompt_tokens" BIGINT,
    ADD COLUMN IF NOT EXISTS "completion_tokens" BIGINT,
    ADD COLUMN IF NOT EXISTS "total_tokens" BIGINT;
