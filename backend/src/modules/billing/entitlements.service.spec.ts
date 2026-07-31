import { HttpStatus } from '@nestjs/common';
import { EntitlementsService, PlanLimitException } from './entitlements.service';
import { SupabaseService } from '@/lib/supabase.service';
import { PrismaService } from '@/lib/prisma.service';
import { RedisService } from '@/lib/redis.service';
import { BASIC_TOKENS_PER_MONTH } from '@/lib/plans';

interface SupabaseFixtures {
  /** Row returned by the users plan lookup. */
  planRow: { subscribed: boolean; subscription_type: string | null };
  /** Count of non-TokenFree rows in user_provider_keys (BYOK detection). */
  byokCount: number;
}

/**
 * Chainable stand-in for the two supabase.admin query shapes the service uses:
 *  - users:               .select(...).eq('id', id).single()
 *  - user_provider_keys:  .select(...).eq('user_id', id).neq('provider', 'tokenfree')
 */
function makeSupabase({ planRow, byokCount }: SupabaseFixtures) {
  const single = jest.fn(async () => ({ data: planRow, error: null }));
  const neq = jest.fn(async () => ({ count: byokCount, error: null }));
  const from = jest.fn((table: string) => {
    if (table === 'users') return { select: () => ({ eq: () => ({ single }) }) };
    if (table === 'user_provider_keys') return { select: () => ({ eq: () => ({ neq }) }) };
    throw new Error(`unexpected table: ${table}`);
  });
  return { admin: { from }, __mocks: { from, single, neq } };
}

function fakeRedisClient() {
  const store = new Map<string, string>();
  return {
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
      return 'OK';
    }),
    __store: store,
  };
}

const USER_ID = '11111111-1111-1111-1111-111111111111';
const BASIC_PLAN_ROW = { subscribed: true, subscription_type: 'basic' };

describe('EntitlementsService.consumeGeneration', () => {
  let redisClient: ReturnType<typeof fakeRedisClient>;
  let prisma: { $queryRaw: jest.Mock; user_usage: { upsert: jest.Mock } };
  let supabase: ReturnType<typeof makeSupabase>;
  let svc: EntitlementsService;

  function buildService(fixtures: SupabaseFixtures) {
    supabase = makeSupabase(fixtures);
    svc = new EntitlementsService(
      supabase as unknown as SupabaseService,
      prisma as unknown as PrismaService,
      { getClient: () => redisClient } as unknown as RedisService,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    redisClient = fakeRedisClient();
    prisma = {
      $queryRaw: jest.fn(),
      user_usage: { upsert: jest.fn(async () => ({})) },
    };
  });

  it('consumes one generation when under the quota', async () => {
    buildService({ planRow: BASIC_PLAN_ROW, byokCount: 0 });
    redisClient.__store.set(`usage:tokens:${USER_ID}:${period()}`, '0');
    prisma.$queryRaw.mockResolvedValue([{ generations: 1 }]);

    await expect(svc.consumeGeneration(USER_ID)).resolves.toBeUndefined();

    // Exactly one $queryRaw: the atomic check-and-increment (token usage came
    // from the Redis cache).
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('throws PLAN_LIMIT (quota "generations") when the quota is exhausted', async () => {
    buildService({ planRow: BASIC_PLAN_ROW, byokCount: 0 });
    redisClient.__store.set(`usage:tokens:${USER_ID}:${period()}`, '0');
    // Zero rows returned: the conditional UPDATE did not apply.
    prisma.$queryRaw.mockResolvedValue([]);

    const err = await svc.consumeGeneration(USER_ID).catch((e) => e);
    expect(err).toBeInstanceOf(PlanLimitException);
    expect(err.getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    expect(err.getResponse()).toMatchObject({
      success: false,
      code: 'PLAN_LIMIT',
      quota: 'generations',
      requiredPlan: 'standard',
    });
  });

  it('trial plan at-limit throws a lifetime generations PLAN_LIMIT', async () => {
    buildService({ planRow: { subscribed: false, subscription_type: null }, byokCount: 0 });
    redisClient.__store.set(`usage:tokens:${USER_ID}:${period()}`, '0');
    prisma.$queryRaw.mockResolvedValue([]);

    const err = await svc.consumeGeneration(USER_ID).catch((e) => e);
    expect(err).toBeInstanceOf(PlanLimitException);
    expect(err.getResponse()).toMatchObject({
      code: 'PLAN_LIMIT',
      quota: 'generations',
      requiredPlan: 'basic',
    });
    expect(err.getResponse().message).toMatch(/lifetime generations limit/);
  });

  it('throws PLAN_LIMIT (quota "tokens") when the monthly token budget is exceeded', async () => {
    buildService({ planRow: BASIC_PLAN_ROW, byokCount: 0 });
    redisClient.__store.set(
      `usage:tokens:${USER_ID}:${period()}`,
      String(BASIC_TOKENS_PER_MONTH),
    );

    const err = await svc.consumeGeneration(USER_ID).catch((e) => e);
    expect(err).toBeInstanceOf(PlanLimitException);
    expect(err.getResponse()).toMatchObject({
      success: false,
      code: 'PLAN_LIMIT',
      quota: 'tokens',
      requiredPlan: 'standard',
      message: 'Monthly AI token allowance exhausted',
    });
    // The generation counter must NOT be consumed once the token gate trips.
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('skips the token quota entirely for a BYOK user', async () => {
    buildService({ planRow: BASIC_PLAN_ROW, byokCount: 1 });
    // Even with the token cache at/above the allowance, BYOK exempts the user.
    redisClient.__store.set(
      `usage:tokens:${USER_ID}:${period()}`,
      String(BASIC_TOKENS_PER_MONTH),
    );
    prisma.$queryRaw.mockResolvedValue([{ generations: 1 }]);

    await expect(svc.consumeGeneration(USER_ID)).resolves.toBeUndefined();
    expect(supabase.__mocks.neq).toHaveBeenCalledWith('provider', 'tokenfree');
    // Only the generation insert ran — no token-usage sum was needed.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('fails OPEN (allows) with a warning when the token usage lookup errors', async () => {
    buildService({ planRow: BASIC_PLAN_ROW, byokCount: 0 });
    // Cache miss, then the DB sum blows up; the generation insert still succeeds.
    prisma.$queryRaw
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce([{ generations: 1 }]);

    await expect(svc.consumeGeneration(USER_ID)).resolves.toBeUndefined();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });
});

/** Same "YYYY-MM" bucket the service computes internally. */
function period(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
