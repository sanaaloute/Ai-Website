# AI-Website Backend Gateway

Standalone NestJS API gateway for the AI-Website project. Exposes the `/api/*` routes documented in `BACKEND_GATEWAY_CONFIG.md` and `API.md`.

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
# Backend configuration now lives in the project root .env file.
# Edit ../.env and fill in required secrets.

# 3. Development
npm run start:dev

# 4. Production build
npm run build
npm run start:prod
```

## Local development without cloud Supabase (recommended)

Start local PostgreSQL + local PostgREST (REST compatibility for Supabase queries)
+ Redis, apply all Prisma migrations, then run backend + worker on one process
connected to Afrikia's local LLM gateway:

```bash
# From repository root (once — downloads PostgREST binary into .local-bin):
npm run setup:local --prefix backend

# Start backend API + worker on port 4000 (uses local Postgres, local auth JWTs,
# filesystem storage in .local-storage/, Afrikia on 127.0.0.1:4010, and sandbox
# YengaPay credentials if YENGAPAY_* or sibling Yawoto/.env are present):
npm run start:local --prefix backend

# Frontend (same-origin /api proxy to local backend):
cd frontend
BACKEND_INTERNAL_URL=http://127.0.0.1:4000 NEXT_PUBLIC_BACKEND_URL= npm run dev
```

In `LOCAL_POSTGRES=true` mode:
- Sign-up, sign-in, refresh, signout and password change use `LocalAuthService` against local `auth.users` + `auth.local_sessions` (JWT verified with `LOCAL_AUTH_JWT_SECRET`).
- All existing Supabase `.from(...)` queries go to local PostgREST (`SupabaseService` rewrites `/rest/v1/` URLs), with service-role JWT bypassing RLS on loopback.
- File/snapshot storage uses local filesystem storage (`LOCAL_STORAGE_DIR`), and ZIP downloads use HMAC-signed `/api/storage/local-zip` URLs.
- Only unauthenticated email password-recovery links still require an external mail/Supabase auth service.

### Optional Docker container override

`docker-compose.local.yml` is an override for `docker-compose.yml` that also adds a local `postgrest` service on the internal network:

```bash
npm run setup:local --prefix backend # ensures .local-bin/postgrest exists
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build postgres postgrest redis backend worker
```

## Required environment variables

- In normal (cloud) mode: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `REDIS_URL`. `E2B_API_KEY` enables cloud sandboxes.
- In local mode (`LOCAL_POSTGRES=true`): `DATABASE_URL` (local Postgres), `REDIS_URL`, `LOCAL_AUTH_JWT_SECRET` (or local default). Supabase env vars are not required.

Optional integrations become real calls when configured:
- Afrikia (`AFRIKIA_API_KEY`, `AFRIKIA_BASE_URL`, OpenAI-compatible local models via `AI_PROVIDER_PRIORITY=afrikia`)
- YengaPay Mobile Money REST (`YENGAPAY_API_KEY`, `YENGAPAY_GROUP_ID`, `YENGAPAY_PROJECT_ID`, `YENGAPAY_WEBHOOK_SECRET`, `YENGAPAY_ENVIRONMENT=sandbox|production`)
- E2B (`e2b`), OpenHost / Coolify, GitHub OAuth

## Implemented routes

- Health: `GET /health`, `GET /live`, `GET /ready`
- Site Studio & generation: `/api/site-builder/*`, `/api/projects/:id/site/*`, `/api/projects/:id/domains/*`
- Public storefront & hosting: `/sites/*`, `/site-assets/*`, `/api/public/sites/*`, `/api/public/orders/:reference/status`
- Merchant YengaPay & orders: `/api/projects/:id/payments/*`, `/api/projects/:id/orders*`, `/api/projects/:id/submissions*`
- Agent / Generation (legacy E2B code builder, available via `/generation?legacy=1`): `/api/agent-stream`, `/api/chat`, etc.
- Billing: `/api/checkout`, `/api/billing/plans`, `/api/payments/:reference/status`, `/api/billing/sync-checkout-session`, `/api/webhooks/yengapay`
- User / Account & Auth: `/api/profile`, `/api/auth/session`, `/api/auth/signin`, `/api/auth/signup`, `/api/auth/refresh`, `/api/auth/signout`

## PocketBase e-commerce deployments

Generated e-commerce sites can now run with a PocketBase backend:

- Frontend: `https://my-website.dpqq.com`
- PocketBase API: `https://pb.my-website.dpqq.com`
- Admin dashboard: `https://pb.my-website.dpqq.com/_/`

The backend provides:
- A reusable PocketBase template (`/api/pocketbase/template`) with collections for products, categories, orders, order items, reviews, and users.
- A deployment renderer (`/api/pocketbase/prepare-deploy`) that produces `docker-compose.yaml`, Dockerfiles, migrations, and hooks for a given domain.
- An OpenHost/Coolify deploy route (`/api/openhost/deploy-pocketbase`) that deploys the docker-compose project and exposes both the frontend and `pb.` subdomain.

The E2B sandbox also sets up PocketBase automatically so the live preview includes a working backend. Use `/api/get-sandbox-pocketbase-info` to retrieve the preview URL and admin credentials.

## Notes

- Authentication uses `httpOnly` cookies (`lc_access_token`, `lc_refresh_token`, `lc_admin_token`). `Authorization: Bearer <token>` and legacy Supabase cookie names are still accepted as fallbacks.
- AI endpoints require a stored AI-Website API key and return `402 Payment Required` when missing.
- SSE streams use raw response streaming with immediate flushing and disconnect handling.
