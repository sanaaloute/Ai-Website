# AI-Website

AI-native application builder. Users describe an app in natural language; AI-Website plans, generates, previews, and deploys a full-stack project inside E2B sandboxes.

## Monorepo

```
ai-website-project/
├── frontend/          # Next.js 16 user-facing app (builder, landing, projects, billing)
├── admin/             # Next.js 16 admin dashboard (users, subscriptions, generations)
├── backend/           # NestJS 11 API gateway (AI, sandboxes, jobs, billing, auth)
└── openhost/          # OpenHost hosting panel (Coolify fork, git submodule) — default deploy target
```

## Stack

- **Frontend / Admin**: Next.js 16, React 18 (frontend) / React 19 (admin), TypeScript, Tailwind CSS, shadcn/ui
- **Backend**: NestJS 11, BullMQ/Redis, Supabase (Postgres + Auth), E2B sandboxes
- **AI Gateway**: OpenAI-compatible provider via `TOKENFREE_BASE_URL` / `TOKENFREE_API_KEY`
- **Deployment**: OpenHost (not Vercel)

## Quick start

0. If you need the OpenHost deploy panel, fetch the submodule:
   ```bash
   git submodule update --init openhost
   ```
1. Copy and fill environment variables:
   ```bash
   cp backend/.env.example backend/.env
   # plus any frontend/admin .env.local files
   ```
2. Start Redis (required for queues and sandbox state).
3. Run the backend:
   ```bash
   cd backend
   npm install
   npm run build
   npm run start
   ```
4. Run the frontend and admin (ports are pinned: frontend 3000, admin 3001):
   ```bash
   cd frontend && npm install && npm run dev
   cd admin && npm install && npm run dev
   ```

## Production scripts

| Script | Purpose |
|---|---|
| `scripts/deploy.sh` | Full redeploy: teardown, build, migrations, nginx + TLS |
| `scripts/upgrade.sh` | In-place upgrade: git pull, rebuild, recreate changed services |
| `scripts/status.sh` | Service status + nginx routing check |
| `scripts/logs.sh [service]` | Follow logs (all or named services) |
| `scripts/restart.sh [service]` | Restart all or named services (no rebuild) |
| `scripts/stop.sh` / `scripts/start.sh` | Stop / start the stack (no rebuild) |

See `DEPLOYMENT.md` for the full deployment runbook.

See `backend/README.md`, `backend/API.md`, and `backend/ADMIN_API.md` for detailed endpoint and deployment guidance.

## Authentication

Both user and admin sessions use `httpOnly` cookies:

- User cookies: `lc_access_token`, `lc_refresh_token`
- Admin cookie: `lc_admin_token`

Frontend and admin requests must use `credentials: 'include'`. The backend still accepts `Authorization: Bearer <token>` as a fallback for legacy clients.

## Key features

- Natural-language app generation with streaming SSE progress
- Atomic project snapshots before every generation
- E2B sandbox lifecycle management (create, attach, renew, kill)
- OpenHost deployment integration
- YengaPay Mobile Money billing in XOF (Burkina Faso prepaid plans) and per-site merchant checkout
- Admin observability: users, subscriptions, agent generation metrics, queue status, sandbox inventory

## Docs

- [`backend/API.md`](backend/API.md) — user/app API reference
- [`backend/ADMIN_API.md`](backend/ADMIN_API.md) — admin API reference
- [`backend/README.md`](backend/README.md) — backend deployment guide
