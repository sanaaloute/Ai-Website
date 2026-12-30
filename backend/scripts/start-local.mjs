#!/usr/bin/env node
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const dotenv = require('dotenv');
const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(backendDir, '..');

const shellOverrides = {
  AI_PROVIDER_PRIORITY: process.env.AI_PROVIDER_PRIORITY,
  AI_ALLOWED_MODELS: process.env.AI_ALLOWED_MODELS,
  AI_DEFAULT_MODEL: process.env.AI_DEFAULT_MODEL,
  PORT: process.env.PORT,
  AFRIKIA_BASE_URL: process.env.AFRIKIA_BASE_URL,
  AFRIKIA_API_KEY: process.env.AFRIKIA_API_KEY,
};

// Load repo-root .env without overriding variables explicitly set in the shell.
dotenv.config({ path: resolve(root, '.env'), override: false, quiet: true });

let afrikiaKey = shellOverrides.AFRIKIA_API_KEY || process.env.AFRIKIA_API_KEY || '';
if (!afrikiaKey) {
  const afrikiaEnvPath = process.env.AFRIKIA_ENV_PATH || resolve(root, '..', 'afrikia', '.env');
  if (existsSync(afrikiaEnvPath)) {
    const parsed = dotenv.parse(readFileSync(afrikiaEnvPath));
    afrikiaKey = parsed.LITELLM_MASTER_KEY || '';
  }
}

// Reuse the user's existing YengaPay merchant sandbox credentials from sibling
// projects when platform YENGAPAY_* vars are not configured. Never logged.
let yenga = {
  apiKey: process.env.YENGAPAY_API_KEY || '',
  groupId: process.env.YENGAPAY_GROUP_ID || '',
  projectId: process.env.YENGAPAY_PROJECT_ID || '',
  webhookSecret: process.env.YENGAPAY_WEBHOOK_SECRET || '',
  environment: process.env.YENGAPAY_ENVIRONMENT || 'sandbox',
};
if ((!yenga.apiKey || !yenga.groupId || !yenga.projectId) && process.env.USE_SIBLING_YENGAPAY !== 'false') {
  const candidates = [
    { path: process.env.YENGAPAY_ENV_PATH || resolve(root, '..', 'Yawoto', '.env'), prefix: 'LEGAL_AI_YENGAPAY_' },
    { path: resolve(root, '..', 'BRVM-stock-ai-agent', '.env'), prefix: 'YENGAPAY_' },
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate.path)) continue;
    const p = dotenv.parse(readFileSync(candidate.path));
    const k = (name) => p[`${candidate.prefix}${name}`] || '';
    if (k('API_KEY') && k('GROUP_ID') && k('PROJECT_ID')) {
      yenga = {
        apiKey: k('API_KEY'),
        groupId: k('GROUP_ID'),
        projectId: k('PROJECT_ID'),
        webhookSecret: k('WEBHOOK_SECRET'),
        // Force sandbox/test locally unless operator explicitly opts into prod.
        environment: 'sandbox',
      };
      console.log(`[start-local] Platform YengaPay sandbox credentials loaded from ${candidate.path} (keys hidden).`);
      break;
    }
  }
}
if (!afrikiaKey) {
  console.warn('[start-local] No Afrikia API key found (set AFRIKIA_API_KEY or place afrikia/.env next to this repo).');
}

const localDb = process.env.LOCAL_DATABASE_URL || 'postgresql://postgres:local-dev-only@127.0.0.1:5432/ai_website?schema=public';
const agentStore = resolve(backendDir, '.agent_store');
mkdirSync(agentStore, { recursive: true });

const localEnv = {
  ...process.env,
  NODE_ENV: 'development',
  APP_ROLE: 'all',
  LOCAL_POSTGRES: 'true',
  DATABASE_URL: localDb,
  DIRECT_URL: localDb,
  LOCAL_POSTGREST_URL: 'http://127.0.0.1:54321',
  LOCAL_AUTH_JWT_SECRET: process.env.LOCAL_AUTH_JWT_SECRET || 'local-only-auth-secret-change-me-32chars',
  LOCAL_STORAGE_DIR: resolve(root, '.local-storage'),
  AGENT_STORE_DIR: agentStore,
  REDIS_URL: process.env.LOCAL_REDIS_URL || 'redis://127.0.0.1:6379/0',
  FRONTEND_ORIGIN: 'http://localhost:3000,http://127.0.0.1:3000',
  APP_URL: process.env.APP_URL || 'http://localhost:3000',
  SITE_URL: process.env.SITE_URL || 'http://localhost:3000',
  COOKIE_DOMAIN: '',
  COOKIE_SECURE: 'false',
  COOKIE_SAME_SITE: 'lax',
  AFRIKIA_BASE_URL: shellOverrides.AFRIKIA_BASE_URL || 'http://127.0.0.1:4010/v1',
  AFRIKIA_API_KEY: afrikiaKey,
  AI_PROVIDER_PRIORITY: shellOverrides.AI_PROVIDER_PRIORITY || 'afrikia',
  AI_ALLOWED_MODELS: shellOverrides.AI_ALLOWED_MODELS || 'nemotron-3.5-bolt-e4b,qwen2.5-7b,qwen3-vl-30b',
  AI_DEFAULT_MODEL: shellOverrides.AI_DEFAULT_MODEL || 'nemotron-3.5-bolt-e4b',
  AI_MODEL_REASONING: 'nemotron-3.5-bolt-e4b',
  AI_MODEL_CODE: 'nemotron-3.5-bolt-e4b',
  AI_MODEL_REVIEW: 'qwen2.5-7b',
  AI_MODEL_FAST: 'qwen2.5-7b',
  AI_MAX_TOKENS: process.env.AI_MAX_TOKENS || '4096',
  AGENT_TOKEN_BUDGET: process.env.AGENT_TOKEN_BUDGET || '300000',
  YENGAPAY_API_KEY: yenga.apiKey,
  YENGAPAY_GROUP_ID: yenga.groupId,
  YENGAPAY_PROJECT_ID: yenga.projectId,
  YENGAPAY_WEBHOOK_SECRET: yenga.webhookSecret,
  YENGAPAY_ENVIRONMENT: yenga.environment || 'sandbox',
  YENGAPAY_BASE_URL: process.env.YENGAPAY_BASE_URL || 'https://api.yengapay.com',
  PUBLIC_API_URL: process.env.PUBLIC_API_URL || 'http://127.0.0.1:4000',
  DEPLOY_BASE_DOMAIN: process.env.LOCAL_DEPLOY_BASE_DOMAIN || '127.0.0.1.nip.io',
  PORT: shellOverrides.PORT || '4000',
};
for (const [key, value] of Object.entries(shellOverrides)) {
  if (value !== undefined) localEnv[key] = value;
}
localEnv.AFRIKIA_API_KEY = afrikiaKey || process.env.AFRIKIA_API_KEY || '';

console.log('[start-local] Starting AI-Website backend with local PostgreSQL/PostgREST and Afrikia LLM gateway...');

const child = spawn(process.execPath, [require.resolve('@nestjs/cli/bin/nest.js'), 'start'], {
  cwd: backendDir,
  env: localEnv,
  stdio: 'inherit',
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => child.kill(sig));
}
child.on('exit', (code) => process.exit(code ?? 0));
