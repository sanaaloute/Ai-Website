-- Enable Row Level Security on every application table (public schema).
--
-- Access model (verified 2026-08-22):
--   * The NestJS backend reads/writes tables exclusively through Prisma
--     (postgres role, table owner) and the Supabase SERVICE-ROLE client.
--     Both bypass RLS, so application behavior is unchanged.
--   * The anon Supabase client is used ONLY for GoTrue auth endpoints
--     (sign-in/sign-up/refresh/password recovery) — never for table access.
--   * The frontend and admin apps never talk to Supabase directly.
--
-- With RLS enabled and NO policies defined, Postgres denies all access for
-- the `anon` and `authenticated` PostgREST roles (default-deny). This closes
-- the exposure where anyone holding the public anon key could read every
-- table via /rest/v1/*. Do NOT add permissive policies unless a table gains
-- a genuine client-direct access path — prefer routing through the backend.

ALTER TABLE "users"                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_integrations"           ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_usage"                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_users"                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_activity_logs"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_generations"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE "agent_dead_jobs"             ENABLE ROW LEVEL SECURITY;
ALTER TABLE "agent_checkpoints"           ENABLE ROW LEVEL SECURITY;
ALTER TABLE "agent_writes"                ENABLE ROW LEVEL SECURITY;
ALTER TABLE "agent_memories"              ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customers"                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions"               ENABLE ROW LEVEL SECURITY;
ALTER TABLE "projects"                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE "files"                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_databases"           ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_password_resets"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions"               ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_events"                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_ai_provider_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_ai_role_models"     ENABLE ROW LEVEL SECURITY;

-- Intentionally NOT using FORCE ROW LEVEL SECURITY: that would also apply
-- RLS to the table owner (the postgres role Prisma connects as) and break
-- the backend. Owner/superuser bypass is the desired behavior here.
