import { AiPlatformConfigService } from './ai-platform-config.service';
import { EncryptionService } from './encryption.service';
import { PlatformCredentialsService } from './platform-credentials.service';
import { PrismaService } from './prisma.service';
import { resetEnvCache } from '@/config/env';

/** Required by env() (the config service reads the provider registry). */
const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
};

/** Every env var the service reads — cleared before each test for determinism. */
const MANAGED_VARS = [
  'TOKENFREE_API_KEY',
  'OPENROUTER_API_KEY',
  'OLLAMA_CLOUD_API_KEY',
  'KIE_AI_API_KEY',
  'AI_PROVIDER_PRIORITY',
];

/** Empty DB: the config service serves pure env/registry defaults. */
const emptyDbPrisma = {
  platform_ai_provider_configs: { findMany: async () => [] },
  platform_ai_role_models: { findMany: async () => [] },
} as unknown as PrismaService;

const encryptionStub = { decrypt: () => null } as unknown as EncryptionService;

describe('PlatformCredentialsService', () => {
  const savedEnv = { ...process.env };
  let svc: PlatformCredentialsService;

  beforeEach(() => {
    process.env = { ...savedEnv, ...BASE_ENV };
    for (const name of MANAGED_VARS) delete process.env[name];
    resetEnvCache();
    // Tested through the real config service with an empty DB (env-only path).
    svc = new PlatformCredentialsService(new AiPlatformConfigService(emptyDbPrisma, encryptionStub));
  });

  afterAll(() => {
    process.env = savedEnv;
    resetEnvCache();
  });

  it('returns credentials in the default priority order, filtered to configured keys', () => {
    process.env.KIE_AI_API_KEY = 'kie-key';
    process.env.TOKENFREE_API_KEY = 'tokenfree-key';
    process.env.OPENROUTER_API_KEY = 'openrouter-key';

    expect(svc.getCredentials()).toEqual([
      { provider: 'tokenfree', apiKey: 'tokenfree-key' },
      { provider: 'openrouter', apiKey: 'openrouter-key' },
      { provider: 'kie_ai', apiKey: 'kie-key' },
    ]);
  });

  it('honors the AI_PROVIDER_PRIORITY order', () => {
    process.env.AI_PROVIDER_PRIORITY = 'kie_ai,tokenfree';
    process.env.TOKENFREE_API_KEY = 'tokenfree-key';
    process.env.KIE_AI_API_KEY = 'kie-key';
    // Configured but not listed in the priority list -> not included.
    process.env.OPENROUTER_API_KEY = 'openrouter-key';

    expect(svc.getCredentials()).toEqual([
      { provider: 'kie_ai', apiKey: 'kie-key' },
      { provider: 'tokenfree', apiKey: 'tokenfree-key' },
    ]);
  });

  it('ignores unknown entries in AI_PROVIDER_PRIORITY', () => {
    process.env.AI_PROVIDER_PRIORITY = 'bogus, openrouter,,also-bogus';
    process.env.OPENROUTER_API_KEY = 'openrouter-key';
    // Configured but not listed -> excluded.
    process.env.TOKENFREE_API_KEY = 'tokenfree-key';

    expect(svc.getCredentials()).toEqual([{ provider: 'openrouter', apiKey: 'openrouter-key' }]);
  });

  it('falls back to the default order when AI_PROVIDER_PRIORITY has no valid entries', () => {
    process.env.AI_PROVIDER_PRIORITY = 'bogus,nope';
    process.env.KIE_AI_API_KEY = 'kie-key';
    process.env.TOKENFREE_API_KEY = 'tokenfree-key';

    expect(svc.getCredentials()).toEqual([
      { provider: 'tokenfree', apiKey: 'tokenfree-key' },
      { provider: 'kie_ai', apiKey: 'kie-key' },
    ]);
  });

  it('reads the TokenFree key from TOKENFREE_API_KEY', () => {
    process.env.TOKENFREE_API_KEY = 'tokenfree-key';

    expect(svc.getCredentials()).toEqual([{ provider: 'tokenfree', apiKey: 'tokenfree-key' }]);
  });

  it('returns an empty list when no platform key is configured', () => {
    expect(svc.getCredentials()).toEqual([]);
    expect(svc.hasAnyCredential()).toBe(false);
  });

  it('reports hasAnyCredential once any single key is set', () => {
    process.env.OLLAMA_CLOUD_API_KEY = 'ollama-key';

    expect(svc.hasAnyCredential()).toBe(true);
    expect(svc.getCredentials()).toEqual([{ provider: 'ollama_cloud', apiKey: 'ollama-key' }]);
  });
});
