import { AiPlatformConfigService } from './ai-platform-config.service';
import { EncryptionService } from './encryption.service';
import { PrismaService } from './prisma.service';
import { resetEnvCache } from '@/config/env';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
  TOKEN_ENCRYPTION_KEY: 'test-encryption-key',
};

/** Every env var the service reads — cleared before each test for determinism. */
const MANAGED_VARS = [
  'TOKENFREE_API_KEY',
  'OPENROUTER_API_KEY',
  'OLLAMA_CLOUD_API_KEY',
  'KIE_AI_API_KEY',
  'AI_PROVIDER_PRIORITY',
  'AI_ALLOWED_MODELS',
  'AI_DEFAULT_MODEL',
  'AI_MODEL_REASONING',
  'AI_MODEL_CODE',
  'AI_MODEL_REVIEW',
  'AI_MODEL_FAST',
];

interface MockTables {
  providerRows: Record<string, unknown>[];
  roleRows: Record<string, unknown>[];
  fail?: boolean;
}

/** Prisma stub reading the (mutatable) tables at call time. */
function makePrisma(tables: MockTables) {
  const read = (rows: Record<string, unknown>[]) =>
    tables.fail ? Promise.reject(new Error('db down')) : Promise.resolve(rows);
  return {
    platform_ai_provider_configs: { findMany: jest.fn(() => read(tables.providerRows)) },
    platform_ai_role_models: { findMany: jest.fn(() => read(tables.roleRows)) },
  } as unknown as PrismaService;
}

describe('AiPlatformConfigService', () => {
  const savedEnv = { ...process.env };
  let encryption: EncryptionService;

  const makeSvc = (tables: MockTables) =>
    new AiPlatformConfigService(makePrisma(tables), encryption);

  beforeEach(() => {
    process.env = { ...savedEnv, ...BASE_ENV };
    for (const name of MANAGED_VARS) delete process.env[name];
    resetEnvCache();
    encryption = new EncryptionService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = savedEnv;
    resetEnvCache();
  });

  it('falls back to env keys and registry models when the DB has no overrides', () => {
    process.env.TOKENFREE_API_KEY = 'tf-key';
    process.env.KIE_AI_API_KEY = 'kie-key';
    const svc = makeSvc({ providerRows: [], roleRows: [] });

    expect(svc.getCredentials()).toEqual([
      { provider: 'tokenfree', apiKey: 'tf-key' },
      { provider: 'kie_ai', apiKey: 'kie-key' },
    ]);

    const configs = svc.getProviderConfigs();
    expect(configs.map((c) => c.id)).toEqual(['tokenfree', 'openrouter', 'ollama_cloud', 'kie_ai', 'afrikia']);
    const tokenfree = configs.find((c) => c.id === 'tokenfree')!;
    expect(tokenfree.keySource).toBe('env');
    expect(tokenfree.models).toEqual(['kimi-k2.5', 'qwen-max']);
    expect(configs.find((c) => c.id === 'openrouter')!.keySource).toBeNull();
  });

  it('returns env/registry defaults on the first read, then applies DB overrides once loaded', async () => {
    process.env.OPENROUTER_API_KEY = 'or-env';
    const svc = makeSvc({
      providerRows: [
        { provider: 'tokenfree', api_key_enc: encryption.encrypt('tf-db-key'), priority: null, models: null },
      ],
      roleRows: [],
    });

    // Sync read before any load: env/registry defaults only.
    expect(svc.getCredentials()).toEqual([{ provider: 'openrouter', apiKey: 'or-env' }]);

    await svc.ensureReady();
    expect(svc.getCredentials()).toEqual([
      { provider: 'tokenfree', apiKey: 'tf-db-key' },
      { provider: 'openrouter', apiKey: 'or-env' },
    ]);
  });

  it('lets DB rows override env keys per provider (db > env)', async () => {
    process.env.TOKENFREE_API_KEY = 'tf-env';
    const svc = makeSvc({
      providerRows: [
        { provider: 'tokenfree', api_key_enc: encryption.encrypt('tf-db'), priority: null, models: null },
      ],
      roleRows: [],
    });

    await svc.refresh();
    const tokenfree = svc.getProviderConfigs().find((c) => c.id === 'tokenfree')!;
    expect(tokenfree.apiKey).toBe('tf-db');
    expect(tokenfree.keySource).toBe('db');
    expect(svc.getCredentials()).toEqual([{ provider: 'tokenfree', apiKey: 'tf-db' }]);
  });

  it('lets DB rows override registry models per provider', async () => {
    const svc = makeSvc({
      providerRows: [{ provider: 'openrouter', api_key_enc: null, priority: null, models: ['or-a', 'or-b'] }],
      roleRows: [],
    });

    await svc.refresh();
    expect(svc.getProviderModels('openrouter')).toEqual(['or-a', 'or-b']);
    // Untouched providers keep the registry defaults.
    expect(svc.getProviderModels('tokenfree')).toEqual(['kimi-k2.5', 'qwen-max']);
    expect(svc.getAllProviderModels()).toEqual(
      expect.arrayContaining(['or-a', 'kimi-k2.5', 'gpt-4o']),
    );
  });

  it('orders credentials by DB priority when set, ahead of env order', async () => {
    process.env.TOKENFREE_API_KEY = 'tf';
    process.env.OPENROUTER_API_KEY = 'or';
    const svc = makeSvc({
      providerRows: [
        { provider: 'openrouter', api_key_enc: null, priority: 1, models: null },
        { provider: 'tokenfree', api_key_enc: null, priority: 2, models: null },
      ],
      roleRows: [],
    });

    await svc.refresh();
    expect(svc.getCredentials().map((c) => c.provider)).toEqual(['openrouter', 'tokenfree']);
    expect(svc.getProviderConfigs().map((c) => [c.id, c.priority])).toEqual([
      ['openrouter', 1],
      ['tokenfree', 2],
      ['ollama_cloud', 3],
      ['kie_ai', 4],
      ['afrikia', 5],
    ]);
  });

  it('applies and reverts per-role model overrides', async () => {
    const tables: MockTables = { providerRows: [], roleRows: [] };
    const svc = makeSvc(tables);

    expect(svc.getRoleModels().reasoning).toEqual(['kimi-k2.5', 'qwen-max']);
    expect(svc.getRoleModelOverrides()).toEqual({});

    tables.roleRows = [{ role: 'reasoning', models: ['custom-reasoner', 'qwen-max'] }];
    await svc.refresh();
    expect(svc.getRoleModels().reasoning).toEqual(['custom-reasoner', 'qwen-max']);
    expect(svc.getRoleModelOverrides()).toEqual({ reasoning: ['custom-reasoner', 'qwen-max'] });
    // Other roles stay on the env/default path.
    expect(svc.getRoleModels().code).toEqual(['kimi-k2.5', 'qwen-max']);

    tables.roleRows = [];
    await svc.refresh();
    expect(svc.getRoleModels().reasoning).toEqual(['kimi-k2.5', 'qwen-max']);
    expect(svc.getRoleModelOverrides()).toEqual({});
  });

  it('fails open on DB errors: defaults before any load, last snapshot after one', async () => {
    process.env.TOKENFREE_API_KEY = 'tf';
    const tables: MockTables = { providerRows: [], roleRows: [], fail: true };
    const svc = makeSvc(tables);

    await expect(svc.refresh()).resolves.toBeUndefined();
    expect(svc.getCredentials()).toEqual([{ provider: 'tokenfree', apiKey: 'tf' }]);

    // Load a good snapshot, then break the DB: the snapshot must survive.
    tables.fail = false;
    tables.providerRows = [
      { provider: 'openrouter', api_key_enc: encryption.encrypt('or-db'), priority: null, models: null },
    ];
    await svc.refresh();
    expect(svc.getCredentials()).toEqual([
      { provider: 'tokenfree', apiKey: 'tf' },
      { provider: 'openrouter', apiKey: 'or-db' },
    ]);

    tables.fail = true;
    await svc.refresh();
    expect(svc.getCredentials()).toEqual([
      { provider: 'tokenfree', apiKey: 'tf' },
      { provider: 'openrouter', apiKey: 'or-db' },
    ]);
  });

  it('never serves raw (non-enc:v1:) keys from the DB and falls back to env', async () => {
    process.env.TOKENFREE_API_KEY = 'tf-env';
    const svc = makeSvc({
      providerRows: [
        { provider: 'tokenfree', api_key_enc: 'sk-hand-edited-plaintext', priority: null, models: null },
        { provider: 'kie_ai', api_key_enc: 'sk-another-plaintext', priority: null, models: null },
      ],
      roleRows: [],
    });

    await svc.refresh();
    const configs = svc.getProviderConfigs();
    expect(configs.find((c) => c.id === 'tokenfree')).toMatchObject({ apiKey: 'tf-env', keySource: 'env' });
    expect(configs.find((c) => c.id === 'kie_ai')).toMatchObject({ apiKey: undefined, keySource: null });
    expect(JSON.stringify(configs)).not.toContain('sk-hand-edited-plaintext');
    expect(JSON.stringify(configs)).not.toContain('sk-another-plaintext');
    expect(svc.getCredentials()).toEqual([{ provider: 'tokenfree', apiKey: 'tf-env' }]);
  });

  it('revalidates the snapshot in the background once the TTL expires', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const tables: MockTables = { providerRows: [], roleRows: [] };
    const svc = makeSvc(tables);
    await svc.refresh();

    tables.providerRows = [{ provider: 'kie_ai', api_key_enc: null, priority: null, models: ['m1'] }];

    // Within the TTL a sync read neither reloads nor changes the answer.
    now += 10_000;
    expect(svc.getProviderModels('kie_ai')).toEqual(['gpt-4o']);

    // Past the TTL a sync read still returns the stale snapshot but kicks off
    // a background reload that the next refresh joins.
    now += 31_000;
    expect(svc.getProviderModels('kie_ai')).toEqual(['gpt-4o']);
    await svc.refresh();
    expect(svc.getProviderModels('kie_ai')).toEqual(['m1']);
  });
});
