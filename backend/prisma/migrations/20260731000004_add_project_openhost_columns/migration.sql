-- AlterTable: OpenHost self-hosted deploy target linkage. openhost_app_uuid is
-- the OpenHost application UUID (used for idempotent redeploys) and
-- openhost_domain_url is the deployed URL — mirroring vercel_project_id /
-- vercel_domain_url for the vercel provider.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "openhost_app_uuid" VARCHAR,
ADD COLUMN IF NOT EXISTS "openhost_domain_url" VARCHAR;
