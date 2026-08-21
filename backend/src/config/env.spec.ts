import { buildEnv } from './env';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
};

const PROD_ENV: Record<string, string> = {
  ...BASE_ENV,
  NODE_ENV: 'production',
  TOKEN_ENCRYPTION_KEY: 'dedicated-encryption-key',
  ADMIN_JWT_SECRET: 'a-strong-admin-secret',
  DATABASE_URL: 'postgres://localhost/db',
  TOKENFREE_API_KEY: 'platform-ai-key',
};

/** Every env var accepted as a platform AI provider key. */
const PLATFORM_KEY_VARS = [
  'TOKENFREE_API_KEY',
  'OPENROUTER_API_KEY',
  'OLLAMA_CLOUD_API_KEY',
  'KIE_AI_API_KEY',
];

describe('buildEnv production fail-fast', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...savedEnv };
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  it('boots in production with the full required set', () => {
    process.env = { ...savedEnv, ...PROD_ENV };
    expect(() => buildEnv()).not.toThrow();
  });

  it('throws in production without TOKEN_ENCRYPTION_KEY', () => {
    process.env = { ...savedEnv, ...PROD_ENV };
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(() => buildEnv()).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it('throws in production with the default ADMIN_JWT_SECRET', () => {
    process.env = { ...savedEnv, ...PROD_ENV };
    process.env.ADMIN_JWT_SECRET = 'change-me-in-production';
    expect(() => buildEnv()).toThrow(/ADMIN_JWT_SECRET/);
  });

  it('throws in production without DATABASE_URL', () => {
    process.env = { ...savedEnv, ...PROD_ENV };
    delete process.env.DATABASE_URL;
    expect(() => buildEnv()).toThrow(/DATABASE_URL/);
  });

  it('throws in production without any platform AI provider key', () => {
    process.env = { ...savedEnv, ...PROD_ENV };
    for (const name of PLATFORM_KEY_VARS) delete process.env[name];
    expect(() => buildEnv()).toThrow(/platform AI provider key/);
  });

  it('boots in production with a non-TokenFree platform key only', () => {
    process.env = { ...savedEnv, ...PROD_ENV };
    for (const name of PLATFORM_KEY_VARS) delete process.env[name];
    process.env.OPENROUTER_API_KEY = 'sk-platform';
    expect(() => buildEnv()).not.toThrow();
  });

  it('stays lenient outside production', () => {
    process.env = { ...savedEnv, ...BASE_ENV };
    delete process.env.TOKEN_ENCRYPTION_KEY;
    delete process.env.ADMIN_JWT_SECRET;
    expect(() => buildEnv()).not.toThrow();
  });
});
