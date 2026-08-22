-- Enable RLS on legacy tables that are no longer in the Prisma schema but
-- still exist in the database. Nothing in the codebase reads them (verified
-- 2026-08-22); with RLS enabled and no policies they become default-deny for
-- the anon/authenticated PostgREST roles like every other table. Service-role
-- and owner access (Prisma) is unaffected. Consider dropping them in a future
-- cleanup once their contents are confirmed disposable.

ALTER TABLE "engagement_heatmap" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "feature_usage"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments"           ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_activities"    ENABLE ROW LEVEL SECURITY;
