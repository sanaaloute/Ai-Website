-- AlterTable: persisted custom domain for a project. Used by the self-hosted
-- (docker) deploy provider to add a Traefik router for the host and by the
-- custom-domain endpoints to return DNS instructions.
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "custom_domain" VARCHAR;
