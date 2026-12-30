import { Logger } from '@nestjs/common';
import { resolve } from 'node:path';

const DEFAULT_LOCAL_AUTH_SECRET = 'local-only-auth-secret-change-me-32chars';

export function isLocalPostgresEnabled(): boolean {
  return process.env.LOCAL_POSTGRES === 'true';
}

export function getLocalAuthJwtSecret(): string {
  const configured = process.env.LOCAL_AUTH_JWT_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (isLocalPostgresEnabled() && (process.env.NODE_ENV ?? 'development') !== 'production') {
    return DEFAULT_LOCAL_AUTH_SECRET;
  }
  return configured ?? '';
}

export function getLocalPostgrestUrl(): string {
  return (process.env.LOCAL_POSTGREST_URL ?? 'http://127.0.0.1:54321').replace(/\/+$/, '');
}

const logger = new Logger('EnvConfig');

function getEnv(name: string, aliases: string[] = []): string | undefined {
  const candidates = [name, ...aliases];
  for (const key of candidates) {
    const value = process.env[key];
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}

function requireEnv(name: string, aliases: string[] = []): string {
  const value = getEnv(name, aliases);
  if (!value) {
    logger.error(`Missing required environment variable: ${name}${aliases.length ? ` (aliases: ${aliases.join(', ')})` : ''}`);
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export interface Env {
  nodeEnv: string;
  port: number;
  host: string;
  frontendOrigin: string;
  corsCredentials: boolean;
  appUrl: string;
  siteUrl: string;
  aiWebsiteApiKeySiteUrl: string;

  /**
   * Platform-owned provider keys. Individually optional; in production at
   * least one key across all providers must be set — enforced at boot.
   * Users never supply their own keys (BYOK removed).
   */
  tokenfreeApiKey?: string;
  openrouterApiKey?: string;
  ollamaCloudApiKey?: string;
  kieAiApiKey?: string;
  /** Comma-separated provider failover order (see PlatformCredentialsService). */
  aiProviderPriority: string;
  aiDefaultModel: string;
  /** Models the agent runtime may use (comma-separated in AI_ALLOWED_MODELS). */
  aiAllowedModels: string[];
  /** Primary model per agent role; must be in aiAllowedModels to take effect. */
  aiModelReasoning: string;
  aiModelCode: string;
  aiModelReview: string;
  aiModelFast: string;
  /** Abort a streaming LLM call when no SSE chunk arrives for this long. */
  aiStreamIdleTimeoutMs: number;
  /** Hard ceiling for one streaming LLM call (including in-stream tool runs). */
  aiStreamTotalTimeoutMs: number;
  /** Hard ceiling for one agent generation job (enforced in the worker). */
  agentJobTimeoutMs: number;

  /** Retries per failed graph node before giving up (wrapNode). */
  agentMaxNodeAttempts: number;
  /** LangGraph recursion limit for one run. */
  agentRecursionLimit: number;
  /** BullMQ worker concurrency (also read directly from process.env at decorator time). */
  agentWorkerConcurrency: number;
  /** Per-user concurrent generation cap. */
  agentMaxConcurrentGenerations: number;
  /** Per-user enqueue cap per minute. */
  agentMaxEnqueuesPerMinute: number;

  /** Hard cap on characters of a single tool result fed back to the model. */
  agentToolResultMaxChars: number;

  /** Sampling temperature per agent role. */
  aiTempReasoning: number;
  aiTempCode: number;
  aiTempReview: number;
  aiTempFast: number;
  /** Optional max_tokens for LLM responses (provider default when unset). */
  aiMaxTokens?: number;

  e2bApiKey: string;

  /** Grace window: renew only sandboxes seen alive within this many ms. */
  sandboxLivenessGraceMs: number;

  localPostgres: boolean;
  localPostgrestUrl: string;
  localAuthJwtSecret: string;
  localStorageDir: string;

  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;

  yengapayApiKey: string;
  yengapayGroupId: string;
  yengapayProjectId: string;
  yengapayWebhookSecret: string;
  yengapayEnvironment: 'sandbox' | 'production';
  yengapayBaseUrl: string;
  /** Public base URL where YengaPay can reach /api/webhooks/yengapay and /sites/*. */
  publicApiUrl: string;

  githubClientId: string;
  githubClientSecret: string;
  githubRedirectUri: string;
  githubCookieDomain: string;

  vercelToken: string;
  vercelTeamId: string;
  vercelDefaultDomain: string;

  // Deployment target: 'vercel' (managed) or self-hosted ('docker' | 'coolify' | 'openhost')
  deployProvider: 'vercel' | 'docker' | 'coolify' | 'openhost';
  deployBaseDomain: string;
  deployWorkspaceDir: string;
  siteNetwork: string;
  siteCpuLimit: string;
  siteMemoryLimit: string;
  siteBuildTimeoutSeconds: number;
  dockerSocket: string;
  coolifyUrl: string;
  coolifyToken: string;
  openhostApiUrl: string;
  openhostApiToken: string;

  adminJwtSecret: string;
  adminJwtAlgorithm: string;
  adminJwtExpiryMinutes: number;
  adminRegistrationSecret: string;

  /** SMTP mail (optional). When SMTP_HOST is unset, mail sending is disabled. */
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom: string;
  /** Base URL of the admin panel (used to build password-reset links). */
  adminUrl: string;

  tokenEncryptionKey?: string;

  /** Enables dev-only stubs (non-production only). Ignored in production. */
  allowDevStubs: boolean;

  redisUrl: string;

  accessTokenCookieName: string;
  refreshTokenCookieName: string;
  adminTokenCookieName: string;
  cookieDomain?: string;
  cookieSameSite: 'strict' | 'lax' | 'none';
  cookieSecure: boolean;

  context7ApiKey?: string;
  mcpDocsEnabled: boolean;
  mcpDocsCacheTtlSeconds: number;

  // Template marketplace
  templatesDir?: string;
  templateRepo: string;
  templateRepoRef: string;
  githubToken?: string;
}

export function buildEnv(): Env {
  const nodeEnv = getEnv('NODE_ENV') ?? 'development';
  const localPostgres = isLocalPostgresEnabled();
  const supabaseUrl = localPostgres
    ? (getEnv('LOCAL_SUPABASE_URL') ?? 'http://127.0.0.1:54321')
    : requireEnv('SUPABASE_URL', ['NEXT_PUBLIC_SUPABASE_URL']);
  const supabaseAnonKey = getEnv('SUPABASE_ANON_KEY', ['NEXT_PUBLIC_SUPABASE_ANON_KEY']) ?? '';
  const supabaseServiceRoleKey = localPostgres
    ? (getEnv('SUPABASE_SERVICE_ROLE_KEY') ?? 'local-service-role')
    : requireEnv('SUPABASE_SERVICE_ROLE_KEY');
  const e2bApiKey = getEnv('E2B_API_KEY') ?? '';
  if (!e2bApiKey) logger.warn('E2B_API_KEY not set (E2B sandbox operations disabled)');
  // YengaPay platform subscription checkout is optional at boot: generated-site
  // merchants configure their own YengaPay keys per project in the dashboard.
  const yengapayApiKey = getEnv('YENGAPAY_API_KEY', ['YENGAPAY_PLATFORM_API_KEY']) ?? '';
  const yengapayGroupId = getEnv('YENGAPAY_GROUP_ID', ['YENGAPAY_PLATFORM_GROUP_ID']) ?? '';
  const yengapayProjectId = getEnv('YENGAPAY_PROJECT_ID', ['YENGAPAY_PLATFORM_PROJECT_ID']) ?? '';
  const yengapayWebhookSecret = getEnv('YENGAPAY_WEBHOOK_SECRET', ['YENGAPAY_PLATFORM_WEBHOOK_SECRET']) ?? '';
  const yengapayEnvRaw = (getEnv('YENGAPAY_ENVIRONMENT') ?? 'sandbox').trim().toLowerCase();
  const yengapayEnvironment = (['production', 'prod', 'live'].includes(yengapayEnvRaw) ? 'production' : 'sandbox') as
    | 'sandbox'
    | 'production';
  if (!yengapayApiKey || !yengapayGroupId || !yengapayProjectId) {
    logger.warn('Platform YengaPay checkout disabled (set YENGAPAY_API_KEY, YENGAPAY_GROUP_ID, YENGAPAY_PROJECT_ID)');
  }

  const redisUrl = requireEnv('REDIS_URL');

  const adminJwtSecret = getEnv('ADMIN_JWT_SECRET') ?? 'change-me-in-production';
  const tokenEncryptionKey = getEnv('TOKEN_ENCRYPTION_KEY');

  if (nodeEnv === 'production') {
    if (!tokenEncryptionKey) {
      throw new Error('TOKEN_ENCRYPTION_KEY must be set in production (integration tokens are encrypted with it)');
    }
    if (!getEnv('ADMIN_JWT_SECRET') || adminJwtSecret === 'change-me-in-production') {
      throw new Error('ADMIN_JWT_SECRET must be set to a strong secret in production (the default is not safe)');
    }
    if (!getEnv('DATABASE_URL')) {
      throw new Error('DATABASE_URL must be set in production');
    }
    // All AI calls run on platform-owned provider keys (BYOK removed): refuse
    // to boot a production instance that cannot make a single AI call.
    const platformKeyVars = ['AFRIKIA_API_KEY', 'TOKENFREE_API_KEY', 'OPENROUTER_API_KEY', 'OLLAMA_CLOUD_API_KEY', 'KIE_AI_API_KEY'];
    if (!platformKeyVars.some((name) => getEnv(name))) {
      throw new Error(`At least one platform AI provider key must be set in production (accepted: ${platformKeyVars.join(', ')})`);
    }
  }

  const vercelToken = getEnv('VERCEL_TOKEN');
  const vercelTeamId = getEnv('VERCEL_TEAM_ID') ?? '';

  const deployProvider = (getEnv('DEPLOY_PROVIDER') ?? 'openhost') as Env['deployProvider'];
  if (deployProvider === 'vercel') {
    if (vercelToken) logger.log('Deploy provider: vercel (enabled)');
    else logger.warn('Deploy provider: vercel (disabled: missing VERCEL_TOKEN)');
  } else if (deployProvider === 'docker') {
    logger.warn('Deploy provider: docker is NOT supported on this platform (no docker.sock mounted) — use DEPLOY_PROVIDER=openhost');
  } else if (deployProvider === 'coolify') {
    const ok = getEnv('COOLIFY_URL') && getEnv('COOLIFY_TOKEN');
    logger.log(`Deploy provider: coolify (${ok ? 'enabled' : 'disabled: missing COOLIFY_URL/COOLIFY_TOKEN'})`);
  } else if (deployProvider === 'openhost') {
    const token = getEnv('OPENHOST_API_TOKEN');
    if (token) logger.log(`Deploy provider: openhost (enabled, ${getEnv('OPENHOST_API_URL') ?? 'http://openhost:8080'})`);
    else logger.warn('Deploy provider: openhost (disabled: missing OPENHOST_API_TOKEN)');
  }

  return {
    nodeEnv,
    port: parseInt(getEnv('PORT') ?? getEnv('APP_PORT') ?? '4000', 10),
    host: getEnv('APP_HOST') ?? '0.0.0.0',
    frontendOrigin: getEnv('FRONTEND_ORIGIN') ?? getEnv('CORS_ORIGINS') ?? getEnv('APP_URL') ?? 'http://localhost:3000',
    corsCredentials: (getEnv('CORS_CREDENTIALS') ?? 'true') === 'true',
    appUrl: getEnv('APP_URL', ['NEXT_PUBLIC_APP_URL']) ?? 'http://localhost:3000',
    siteUrl: getEnv('SITE_URL', ['APP_URL', 'NEXT_PUBLIC_APP_URL']) ?? 'http://localhost:3000',
    aiWebsiteApiKeySiteUrl: getEnv('AI_WEBSITE_API_KEY_SITE_URL', ['NEXT_PUBLIC_AI_WEBSITE_API_KEY_SITE_URL']) ?? 'https://www.tokenfree.com',

    tokenfreeApiKey: getEnv('TOKENFREE_API_KEY'),
    openrouterApiKey: getEnv('OPENROUTER_API_KEY'),
    ollamaCloudApiKey: getEnv('OLLAMA_CLOUD_API_KEY'),
    kieAiApiKey: getEnv('KIE_AI_API_KEY'),
    aiProviderPriority: getEnv('AI_PROVIDER_PRIORITY') ?? 'tokenfree,openrouter,ollama_cloud,kie_ai',
    aiDefaultModel: getEnv('AI_DEFAULT_MODEL') ?? 'qwen-max',
    aiAllowedModels: (getEnv('AI_ALLOWED_MODELS') ?? 'kimi-k2.5,qwen-max')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean),
    aiModelReasoning: getEnv('AI_MODEL_REASONING') ?? 'kimi-k2.5',
    aiModelCode: getEnv('AI_MODEL_CODE') ?? 'kimi-k2.5',
    aiModelReview: getEnv('AI_MODEL_REVIEW') ?? 'kimi-k2.5',
    aiModelFast: getEnv('AI_MODEL_FAST') ?? 'qwen-max',
    aiStreamIdleTimeoutMs: parseInt(getEnv('AI_STREAM_IDLE_TIMEOUT_MS') ?? '120000', 10),
    aiStreamTotalTimeoutMs: parseInt(getEnv('AI_STREAM_TOTAL_TIMEOUT_MS') ?? '1200000', 10),
    agentJobTimeoutMs: parseInt(getEnv('AGENT_JOB_TIMEOUT_MS') ?? '1800000', 10),

    agentMaxNodeAttempts: parseInt(getEnv('AGENT_MAX_NODE_ATTEMPTS') ?? '3', 10),
    agentRecursionLimit: parseInt(getEnv('AGENT_RECURSION_LIMIT') ?? '50', 10),
    agentWorkerConcurrency: parseInt(getEnv('AGENT_WORKER_CONCURRENCY') ?? '4', 10),
    agentMaxConcurrentGenerations: parseInt(getEnv('AGENT_MAX_CONCURRENT_GENERATIONS') ?? '2', 10),
    agentMaxEnqueuesPerMinute: parseInt(getEnv('AGENT_MAX_ENQUEUES_PER_MINUTE') ?? '10', 10),
    agentToolResultMaxChars: parseInt(getEnv('AGENT_TOOL_RESULT_MAX_CHARS') ?? '20000', 10),

    aiTempReasoning: parseFloat(getEnv('AI_TEMP_REASONING') ?? '0.3'),
    aiTempCode: parseFloat(getEnv('AI_TEMP_CODE') ?? '0.3'),
    aiTempReview: parseFloat(getEnv('AI_TEMP_REVIEW') ?? '0.2'),
    aiTempFast: parseFloat(getEnv('AI_TEMP_FAST') ?? '0.7'),
    aiMaxTokens: getEnv('AI_MAX_TOKENS') ? parseInt(getEnv('AI_MAX_TOKENS')!, 10) : undefined,

    e2bApiKey,
    sandboxLivenessGraceMs: parseInt(getEnv('SANDBOX_LIVENESS_GRACE_MS') ?? '900000', 10),

    localPostgres,
    localPostgrestUrl: getLocalPostgrestUrl(),
    localAuthJwtSecret: getLocalAuthJwtSecret(),
    localStorageDir: resolve(getEnv('LOCAL_STORAGE_DIR') ?? '.local-storage'),

    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,

    yengapayApiKey,
    yengapayGroupId,
    yengapayProjectId,
    yengapayWebhookSecret,
    yengapayEnvironment,
    yengapayBaseUrl: (getEnv('YENGAPAY_BASE_URL') ?? 'https://api.yengapay.com').replace(/\/+$/, ''),
    publicApiUrl: (getEnv('PUBLIC_API_URL') ?? (localPostgres ? 'http://127.0.0.1:4000' : getEnv('APP_URL') ?? 'http://localhost:4000')).replace(/\/+$/, ''),

    githubClientId: getEnv('GITHUB_CLIENT_ID', ['NEXT_PUBLIC_GITHUB_APP_ID']) ?? '',
    githubClientSecret: getEnv('GITHUB_CLIENT_SECRET', ['NEXT_PUBLIC_GITHUB_APP_SECRET']) ?? '',
    githubRedirectUri: getEnv('GITHUB_REDIRECT_URI') ?? 'http://localhost:3000/api/github/callback',
    githubCookieDomain: getEnv('GITHUB_COOKIE_DOMAIN') ?? 'localhost',

    vercelToken: vercelToken ?? '',
    vercelTeamId,
    vercelDefaultDomain: getEnv('VERCEL_DEFAULT_DOMAIN') ?? 'vercel.app',

    deployProvider,
    deployBaseDomain: getEnv('DEPLOY_BASE_DOMAIN') ?? 'localhost',
    deployWorkspaceDir: getEnv('DEPLOY_WORKSPACE_DIR') ?? '/var/lib/ai-website/sites',
    siteNetwork: getEnv('SITE_NETWORK') ?? 'aiwebsite_web',
    siteCpuLimit: getEnv('SITE_CPU_LIMIT') ?? '1.0',
    siteMemoryLimit: getEnv('SITE_MEMORY_LIMIT') ?? '512m',
    siteBuildTimeoutSeconds: parseInt(getEnv('SITE_BUILD_TIMEOUT_SECONDS') ?? '600', 10),
    dockerSocket: getEnv('DOCKER_SOCKET') ?? '/var/run/docker.sock',
    coolifyUrl: getEnv('COOLIFY_URL') ?? '',
    coolifyToken: getEnv('COOLIFY_TOKEN') ?? '',
    openhostApiUrl: getEnv('OPENHOST_API_URL') ?? 'http://openhost:8080',
    openhostApiToken: getEnv('OPENHOST_API_TOKEN') ?? '',

    adminJwtSecret,
    adminJwtAlgorithm: getEnv('ADMIN_JWT_ALGORITHM') ?? 'HS256',
    adminJwtExpiryMinutes: parseInt(getEnv('ADMIN_JWT_EXPIRY_MINUTES') ?? '1440', 10),
    adminRegistrationSecret: getEnv('ADMIN_REGISTRATION_SECRET') ?? '',

    smtpHost: getEnv('SMTP_HOST'),
    smtpPort: parseInt(getEnv('SMTP_PORT') ?? '587', 10),
    smtpSecure: (getEnv('SMTP_SECURE') ?? 'false') === 'true',
    smtpUser: getEnv('SMTP_USER'),
    smtpPass: getEnv('SMTP_PASS'),
    smtpFrom: getEnv('SMTP_FROM') ?? 'AI-Website <no-reply@ai-web-builder.com>',
    adminUrl: (getEnv('ADMIN_URL') ?? 'http://localhost:3001').replace(/\/+$/, ''),

    tokenEncryptionKey,

    allowDevStubs: (getEnv('ALLOW_DEV_STUBS') ?? 'false') === 'true',

    redisUrl,

    accessTokenCookieName: getEnv('ACCESS_TOKEN_COOKIE_NAME') ?? 'lc_access_token',
    refreshTokenCookieName: getEnv('REFRESH_TOKEN_COOKIE_NAME') ?? 'lc_refresh_token',
    adminTokenCookieName: getEnv('ADMIN_TOKEN_COOKIE_NAME') ?? 'lc_admin_token',
    cookieDomain: getEnv('COOKIE_DOMAIN'),
    cookieSameSite: (getEnv('COOKIE_SAME_SITE') ?? 'lax') as 'strict' | 'lax' | 'none',
    cookieSecure: (getEnv('COOKIE_SECURE') ?? 'false') === 'true',

    context7ApiKey: getEnv('CONTEXT7_API_KEY'),
    mcpDocsEnabled: (getEnv('MCP_DOCS_ENABLED') ?? 'true') === 'true',
    mcpDocsCacheTtlSeconds: parseInt(getEnv('MCP_DOCS_CACHE_TTL_SECONDS') ?? '3600', 10),

    templatesDir: getEnv('TEMPLATES_DIR'),
    templateRepo: getEnv('TEMPLATE_REPO') ?? '',
    templateRepoRef: getEnv('TEMPLATE_REPO_REF') ?? 'main',
    githubToken: getEnv('GITHUB_TOKEN'),
  };
}

let cachedEnv: Env | null = null;

export function env(): Env {
  if (!cachedEnv) {
    cachedEnv = buildEnv();
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
