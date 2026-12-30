ALTER TABLE "project_payment_integrations" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();
ALTER TABLE "project_domains" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();
ALTER TABLE "site_orders" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();
ALTER TABLE "site_submissions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();
