-- CreateTable: per-project managed Postgres provisioning metadata. The actual
-- schema/role live on the platform Postgres and are created via raw SQL by the
-- database module; this table tracks them so re-provisioning is idempotent and
-- deploys can look up the connection string.
CREATE TABLE IF NOT EXISTS "project_databases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "schema_name" VARCHAR NOT NULL,
    "role_name" VARCHAR NOT NULL,
    "password_encrypted" TEXT NOT NULL,
    "status" VARCHAR NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_databases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "project_databases_project_id_key" ON "project_databases"("project_id");

-- AddForeignKey
ALTER TABLE "project_databases" ADD CONSTRAINT "project_databases_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
