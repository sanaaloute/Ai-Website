ALTER TABLE "customers" RENAME COLUMN "paddle_customer_id" TO "provider_customer_id";
ALTER TABLE "customers" ALTER COLUMN "provider_customer_id" DROP NOT NULL;
ALTER TABLE "customers" ADD COLUMN "provider" VARCHAR NOT NULL DEFAULT 'yengapay';
ALTER TABLE "customers" ADD COLUMN "phone" VARCHAR;

ALTER TABLE "subscriptions" RENAME COLUMN "paddle_subscription_id" TO "external_subscription_id";
ALTER TABLE "subscriptions" RENAME COLUMN "paddle_price_id" TO "external_price_id";
ALTER TABLE "subscriptions" ADD COLUMN "provider" VARCHAR NOT NULL DEFAULT 'yengapay';
ALTER TABLE "subscriptions" ADD COLUMN "currency" VARCHAR NOT NULL DEFAULT 'XOF';

ALTER TABLE "payments" RENAME COLUMN "paddle_transaction_id" TO "reference";
CREATE UNIQUE INDEX "payments_reference_key" ON "payments"("reference");
ALTER TABLE "payments" ADD COLUMN "provider" VARCHAR NOT NULL DEFAULT 'yengapay';
ALTER TABLE "payments" ADD COLUMN "payment_intent_id" VARCHAR;
ALTER TABLE "payments" ADD COLUMN "external_transaction_id" VARCHAR;
ALTER TABLE "payments" ADD COLUMN "payment_source" VARCHAR;
ALTER TABLE "payments" ALTER COLUMN "currency" SET DEFAULT 'XOF';
ALTER TABLE "payments" ADD COLUMN "plan" VARCHAR;
ALTER TABLE "payments" ADD COLUMN "billing_interval" VARCHAR;
ALTER TABLE "payments" ADD COLUMN "checkout_url" VARCHAR;
ALTER TABLE "payments" ADD COLUMN "is_sandbox" BOOLEAN;
ALTER TABLE "payments" ADD COLUMN "metadata" JSONB;
ALTER TABLE "payments" ADD COLUMN "paid_at" TIMESTAMPTZ(6);
ALTER TABLE "payments" ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_user_id_fkey";
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "projects" ADD COLUMN "site_slug" VARCHAR;
CREATE UNIQUE INDEX "projects_site_slug_key" ON "projects"("site_slug");

CREATE TABLE "site_blueprints" (
  "project_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "draft" JSONB NOT NULL,
  "published" JSONB,
  "draft_version" INTEGER NOT NULL DEFAULT 1,
  "published_version" INTEGER NOT NULL DEFAULT 0,
  "history" JSONB,
  "last_prompt" VARCHAR,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_at" TIMESTAMPTZ(6),
  CONSTRAINT "site_blueprints_pkey" PRIMARY KEY ("project_id")
);
CREATE INDEX "ix_site_blueprints_user_id" ON "site_blueprints"("user_id");

CREATE TABLE "site_pages" (
  "project_id" UUID NOT NULL,
  "path" VARCHAR NOT NULL DEFAULT '/',
  "html" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "site_pages_pkey" PRIMARY KEY ("project_id", "path")
);

CREATE TABLE "project_payment_integrations" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "provider" VARCHAR NOT NULL DEFAULT 'yengapay',
  "yengapay_group_id" VARCHAR NOT NULL,
  "yengapay_project_id" VARCHAR NOT NULL,
  "api_key_enc" TEXT NOT NULL,
  "webhook_secret_enc" TEXT,
  "environment" VARCHAR NOT NULL DEFAULT 'sandbox',
  "enabled_methods" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "allow_cod" BOOLEAN NOT NULL DEFAULT true,
  "allow_whatsapp" BOOLEAN NOT NULL DEFAULT true,
  "whatsapp_number" VARCHAR,
  "delivery_zones" JSONB,
  "last_verified_at" TIMESTAMPTZ(6),
  "last_verify_message" VARCHAR,
  "last_is_sandbox" BOOLEAN,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_payment_integrations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "project_payment_integrations_project_id_key" ON "project_payment_integrations"("project_id");
CREATE INDEX "ix_project_payment_integrations_user_id" ON "project_payment_integrations"("user_id");

CREATE TABLE "project_domains" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "hostname" VARCHAR NOT NULL,
  "status" VARCHAR NOT NULL DEFAULT 'pending_dns',
  "verification_token" VARCHAR NOT NULL,
  "dns_verified" BOOLEAN NOT NULL DEFAULT false,
  "dns_records" JSONB,
  "ssl_status" VARCHAR NOT NULL DEFAULT 'pending',
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "last_checked_at" TIMESTAMPTZ(6),
  "verified_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_domains_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "project_domains_hostname_key" ON "project_domains"("hostname");
CREATE INDEX "ix_project_domains_project_id" ON "project_domains"("project_id");
CREATE INDEX "ix_project_domains_user_id" ON "project_domains"("user_id");

CREATE TABLE "site_orders" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "reference" VARCHAR NOT NULL,
  "customer_name" VARCHAR NOT NULL,
  "customer_phone" VARCHAR NOT NULL,
  "customer_email" VARCHAR,
  "delivery_mode" VARCHAR NOT NULL DEFAULT 'delivery',
  "delivery_zone" VARCHAR,
  "delivery_address" VARCHAR,
  "items" JSONB,
  "notes" VARCHAR,
  "subtotal_xof" INTEGER NOT NULL DEFAULT 0,
  "delivery_fee_xof" INTEGER NOT NULL DEFAULT 0,
  "amount_xof" INTEGER NOT NULL,
  "currency" VARCHAR NOT NULL DEFAULT 'XOF',
  "payment_method" VARCHAR NOT NULL DEFAULT 'mobile_money',
  "payment_status" VARCHAR NOT NULL DEFAULT 'pending',
  "fulfillment_status" VARCHAR NOT NULL DEFAULT 'pending',
  "payment_intent_id" VARCHAR,
  "external_transaction_id" VARCHAR,
  "payment_source" VARCHAR,
  "operator_transaction_id" VARCHAR,
  "manual_payment_reference" VARCHAR,
  "payment_fees_xof" INTEGER,
  "checkout_url" VARCHAR,
  "is_sandbox" BOOLEAN,
  "receipt_number" VARCHAR,
  "customer_notified_at" TIMESTAMPTZ(6),
  "paid_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "site_orders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "site_orders_reference_key" ON "site_orders"("reference");
CREATE INDEX "ix_site_orders_project_created" ON "site_orders"("project_id", "created_at" DESC);
CREATE INDEX "ix_site_orders_project_payment_status" ON "site_orders"("project_id", "payment_status");

CREATE TABLE "site_submissions" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "reference" VARCHAR NOT NULL,
  "type" VARCHAR NOT NULL DEFAULT 'lead',
  "name" VARCHAR NOT NULL,
  "phone" VARCHAR NOT NULL,
  "email" VARCHAR,
  "service" VARCHAR,
  "preferred_date" VARCHAR,
  "preferred_time" VARCHAR,
  "message" VARCHAR,
  "status" VARCHAR NOT NULL DEFAULT 'new',
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "site_submissions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "site_submissions_reference_key" ON "site_submissions"("reference");
CREATE INDEX "ix_site_submissions_project_created" ON "site_submissions"("project_id", "created_at" DESC);

ALTER TABLE "site_blueprints" ADD CONSTRAINT "site_blueprints_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_pages" ADD CONSTRAINT "site_pages_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_payment_integrations" ADD CONSTRAINT "project_payment_integrations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_domains" ADD CONSTRAINT "project_domains_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_orders" ADD CONSTRAINT "site_orders_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_submissions" ADD CONSTRAINT "site_submissions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "site_blueprints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "site_pages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_payment_integrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_domains" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "site_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "site_submissions" ENABLE ROW LEVEL SECURITY;
