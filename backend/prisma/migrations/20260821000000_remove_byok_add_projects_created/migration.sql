-- DropTable: per-user BYOK provider keys — all AI calls now use platform-owned
-- provider keys from env (see PlatformCredentialsService).
DROP TABLE "user_provider_keys";

-- DropColumn: legacy single API key + active provider pointer on users
ALTER TABLE "users" DROP COLUMN "ai_website_api_key",
    DROP COLUMN "active_provider";

-- AddColumn: monthly project creation counter (projects-per-month plan limit)
ALTER TABLE "user_usage" ADD COLUMN "projects_created" INTEGER NOT NULL DEFAULT 0;
