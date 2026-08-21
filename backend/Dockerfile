# Backend images — split into a slim API image and a Chromium-enabled worker
# image. The API never launches a browser (all chromium.launch call sites are
# agent-graph nodes, which run only in the worker role; /api/screenshot uses
# the Google PageSpeed API), so it no longer carries ~1.5GB of Playwright
# browsers. The worker installs ONLY the Chromium headless shell (the old
# image also shipped Firefox + WebKit + full Chromium, none of which are ever
# launched).

FROM node:24-bookworm-slim AS base

# Install dependencies (including dev deps needed for the build)
FROM base AS deps
WORKDIR /app
COPY package*.json ./
# Optional npm registry mirror (build arg NPM_REGISTRY, e.g.
# https://registry.npmmirror.com where npmjs.org is slow/blocked).
ARG NPM_REGISTRY=
RUN if [ -n "$NPM_REGISTRY" ]; then npm config set registry "$NPM_REGISTRY"; fi && \
    npm config set fetch-retries 5 && \
    npm config set fetch-timeout 120000 && \
    npm config set maxsockets 3 && \
    # Retries must not mask a final failure: without the explicit exit the
    # loop's last echo/sleep would exit 0 and cache an empty node_modules.
    (npm ci || (sleep 10 && npm ci) || (sleep 10 && npm ci))

# Build the application
FROM deps AS builder
WORKDIR /app
COPY . .
RUN npm run prisma:generate
RUN npm run build
# Remove dev dependencies to keep the production image small
RUN npm prune --production

# Shared runtime layer: app artifacts, non-root user, writable dirs.
FROM base AS runtime-base
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

# Create non-root user
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nestjs

# Copy only the built artifacts and production dependencies
COPY --from=builder --chown=nestjs:nodejs /app/dist ./dist
COPY --from=builder --chown=nestjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nestjs:nodejs /app/package*.json ./
COPY --from=builder --chown=nestjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nestjs:nodejs /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder --chown=nestjs:nodejs /app/scripts/worker-healthcheck.mjs ./scripts/worker-healthcheck.mjs

# Ensure the default agent store directory is writable by the non-root user.
RUN mkdir -p /app/.agent_store && chown -R nestjs:nodejs /app/.agent_store

# git is kept: the retained self-hosted deploy runner source
# (src/lib/deploy/docker.runner.ts, kept for platforms that DO mount a Docker
# socket) shells out to `git clone`. docker.io is not installed — this stack
# never mounts /var/run/docker.sock and DEPLOY_PROVIDER=docker is routed to an
# explicit unsupported stub (unsupported-docker.runner.ts).
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /var/lib/ai-website/sites && chown -R nestjs:nodejs /var/lib/ai-website

# ─── API image (ai-web-builder-backend) ──────────────────────────────────────
# No browsers: the API process (APP_ROLE=api) never runs agent-graph nodes.
FROM runtime-base AS runner-api

USER nestjs

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:4000/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main"]

# ─── Worker image (ai-web-builder-worker) ────────────────────────────────────
# Agent-graph QA nodes launch headless Chromium locally (visual-qa,
# functional-qa, a11y-reviewer, e2e-test-generator). Every launch site uses
# { headless: true }, so the Chromium HEADLESS SHELL alone is enough —
# full Chromium, Firefox and WebKit are deliberately not installed.
FROM runtime-base AS runner-worker

# Install browsers into a shared path (default is ~/.cache, which would land
# in root's home at build time and be unreadable by the nestjs runtime user).
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx playwright install --with-deps --only-shell chromium \
    && chown -R nestjs:nodejs /ms-playwright

USER nestjs

# Compose overrides this with the same command; declared for standalone runs.
CMD ["node", "dist/main-worker"]
