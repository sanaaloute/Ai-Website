-- CreateTable: admin-dashboard-managed AI provider overrides (encrypted keys,
-- failover priority, per-provider model lists). NULL columns mean "no override"
-- — the backend falls back to env keys / registry defaults per item.
CREATE TABLE IF NOT EXISTS "platform_ai_provider_configs" (
    "provider" VARCHAR NOT NULL,
    "api_key_enc" TEXT,
    "priority" INTEGER,
    "models" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_ai_provider_configs_pkey" PRIMARY KEY ("provider")
);

-- CreateTable: admin-dashboard-managed model lists per agent task role
-- (reasoning / code / review / fast). A missing row means the env/default
-- resolution path stays in effect for that role.
CREATE TABLE IF NOT EXISTS "platform_ai_role_models" (
    "role" VARCHAR NOT NULL,
    "models" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_ai_role_models_pkey" PRIMARY KEY ("role")
);
