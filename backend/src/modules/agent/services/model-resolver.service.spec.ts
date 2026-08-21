import { ModelResolverService } from './model-resolver.service';
import { AiPlatformConfigService } from '@/lib/ai-platform-config.service';
import { EncryptionService } from '@/lib/encryption.service';
import { PrismaService } from '@/lib/prisma.service';
import { resetEnvCache } from '@/config/env';

const REQUIRED_ENV: Record<string, string> = {
  SUPABASE_URL: 'http://localhost',
  SUPABASE_SERVICE_ROLE_KEY: 'test-key',
  E2B_API_KEY: 'test-key',
  REDIS_URL: 'redis://localhost:6379',
};

const AI_ENV_KEYS = [
  'AI_ALLOWED_MODELS',
  'AI_DEFAULT_MODEL',
  'AI_MODEL_REASONING',
  'AI_MODEL_CODE',
  'AI_MODEL_REVIEW',
  'AI_MODEL_FAST',
];

const encryptionStub = { decrypt: () => null } as unknown as EncryptionService;

function makePrisma(providerRows: Record<string, unknown>[] = [], roleRows: Record<string, unknown>[] = []) {
  return {
    platform_ai_provider_configs: { findMany: async () => providerRows },
    platform_ai_role_models: { findMany: async () => roleRows },
  } as unknown as PrismaService;
}

describe('ModelResolverService', () => {
  const originalEnv = { ...process.env };

  const newResolver = (prisma: PrismaService = makePrisma()) =>
    new ModelResolverService(new AiPlatformConfigService(prisma, encryptionStub));

  beforeEach(() => {
    process.env = { ...originalEnv, ...REQUIRED_ENV };
    for (const key of AI_ENV_KEYS) delete process.env[key];
    resetEnvCache();
  });

  afterAll(() => {
    process.env = originalEnv;
    resetEnvCache();
  });

  it('defaults to the built-in allowlist with role-specific primaries', () => {
    const resolver = newResolver();
    expect(resolver.resolveSequence('executor')).toEqual(['kimi-k2.5', 'qwen-max']);
    expect(resolver.resolveSequence('planner')).toEqual(['kimi-k2.5', 'qwen-max']);
  });

  it('honors AI_ALLOWED_MODELS and per-role primaries', () => {
    process.env.AI_ALLOWED_MODELS = 'a,b,c';
    process.env.AI_MODEL_CODE = 'c';
    resetEnvCache();
    const resolver = newResolver();
    // AI_DEFAULT_MODEL (qwen-max) survives via the provider-model union even
    // though it is not in AI_ALLOWED_MODELS.
    expect(resolver.resolveSequence('executor')).toEqual(['c', 'qwen-max', 'a', 'b']);
  });

  it('drops AI_DEFAULT_MODEL outside the allowlist and provider models (loudly, not silently)', () => {
    process.env.AI_DEFAULT_MODEL = 'gpt-99-virtual';
    resetEnvCache();
    const resolver = newResolver();
    expect(resolver.resolveSequence('planner')).toEqual(['kimi-k2.5', 'qwen-max']);
  });

  it('treats registry provider models as allowed (allowlist union)', () => {
    // gpt-4o is not in AI_ALLOWED_MODELS but is the kie_ai registry model.
    process.env.AI_DEFAULT_MODEL = 'gpt-4o';
    resetEnvCache();
    const resolver = newResolver();
    expect(resolver.resolveSequence('planner')).toEqual(['kimi-k2.5', 'gpt-4o', 'qwen-max']);
  });

  it('uses DB provider model overrides for provider-scoped sequences', async () => {
    const config = new AiPlatformConfigService(
      makePrisma([{ provider: 'openrouter', api_key_enc: null, priority: null, models: ['or-big', 'or-small'] }]),
      encryptionStub,
    );
    await config.ensureReady();
    const resolver = new ModelResolverService(config);
    expect(resolver.resolveSequence('executor', 'openrouter')).toEqual(['or-big', 'or-small']);
    // Fast roles get the lightest model first.
    expect(resolver.resolveSequence('reviewer', 'openrouter')).toEqual(['or-small', 'or-big']);
  });

  it('prefers DB role model overrides when the models are allowed', async () => {
    const config = new AiPlatformConfigService(
      makePrisma(
        [{ provider: 'openrouter', api_key_enc: null, priority: null, models: ['or-big'] }],
        [{ role: 'code', models: ['or-big', 'kimi-k2.5'] }],
      ),
      encryptionStub,
    );
    await config.ensureReady();
    const resolver = new ModelResolverService(config);
    expect(resolver.resolveSequence('executor')).toEqual(['or-big', 'kimi-k2.5']);
  });

  it('isAllowedModel uses the env allowlist', () => {
    process.env.AI_ALLOWED_MODELS = 'x';
    resetEnvCache();
    const resolver = newResolver();
    expect(resolver.isAllowedModel('x')).toBe(true);
    expect(resolver.isAllowedModel('kimi-k2.5')).toBe(false);
    expect(resolver.isAllowedModel(undefined)).toBe(false);
  });
});
