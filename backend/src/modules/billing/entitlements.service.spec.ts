import { HttpStatus } from '@nestjs/common';
import { EntitlementsService, PlanLimitException } from './entitlements.service';
import { SupabaseService } from '@/lib/supabase.service';
import { PrismaService } from '@/lib/prisma.service';
import { RedisService } from '@/lib/redis.service';
import { BASIC_TOKENS_PER_MONTH } from '@/lib/plans';

interface SupabaseFixtures {
  /** Row returned by the users plan lookup. */
  planRow: { subscribed: boolean; subscription_type: string | null };
  /** Count of the user's live projects (total project cap). */
  projectsCount?: number;
}

/**
 * Chainable stand-in for the two supabase.admin query shapes the service uses:
 *  - users:    .select(...).eq('id', id).single()
 *  - projects: .select('id', { count: 'exact', head: true }).eq('user_id', id)
 */
function makeSupabase({ planRow, projectsCount = 0 }: SupabaseFixtures) {
  const single = jest.fn(async () => ({ data: planRow, error: null }));
  const projectsEq = jest.fn(async () => ({ count: projectsCount, error: null }));
  const from = jest.fn((table: string) => {
    if (table === 'users') return { select: () => ({ eq: () => ({ single }) }) };
    if (table === 'projects') return { select: () => ({ eq: projectsEq }) };
    throw new Error(`unexpected table: ${table}`);
  });
  return { admin: { from }, __mocks: { from, single, projectsEq } };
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

function buildService(
  supabase: ReturnType<typeof makeSupabase>,
  prisma: { $queryRaw: jest.Mock; user_usage: { upsert: jest.Mock; findUnique: jest.Mock } },
  redisClient: ReturnType<typeof fakeRedisClient>,
): EntitlementsService {
  return new EntitlementsService(
    supabase as unknown as SupabaseService,
    prisma as unknown as PrismaService,
    { getClient: () => redisClient } as unknown as RedisService,
  );
}

/** Same "YYYY-MM" bucket the service computes internally. */
function period(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

describe('EntitlementsService.consumeGeneration', () => {
  let redisClient: ReturnType<typeof fakeRedisClient>;
  let prisma: { $queryRaw: jest.Mock; user_usage: { upsert: jest.Mock; findUnique: jest.Mock } };

  beforeEach(() => {
    jest.clearAllMocks();
    redisClient = fakeRedisClient();
    prisma = {
      $queryRaw: jest.fn(),
      user_usage: { upsert: jest.fn(async () => ({})), findUnique: jest.fn(async () => null) },
    };
  });

  it('consumes one generation when under the quota', async () => {
    const svc = buildService(makeSupabase({ planRow: BASIC_PLAN_ROW }), prisma, redisClient);
    redisClient.__store.set(`usage:tokens:${USER_ID}:${period()}`, '0');
    prisma.$queryRaw.mockResolvedValue([{ generations: 1 }]);

    await expect(svc.consumeGeneration(USER_ID)).resolves.toBeUndefined();

    // Exactly one $queryRaw: the atomic check-and-increment (token usage came
    // from the Redis cache).
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('throws PLAN_LIMIT (quota "generations") when the quota is exhausted', async () => {
    const svc = buildService(makeSupabase({ planRow: BASIC_PLAN_ROW }), prisma, redisClient);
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
    const svc = buildService(
      makeSupabase({ planRow: { subscribed: false, subscription_type: null } }),
      prisma,
      redisClient,
    );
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

  it('applies the token cap to every user (BYOK exemption removed)', async () => {
    const supabase = makeSupabase({ planRow: BASIC_PLAN_ROW });
    const svc = buildService(supabase, prisma, redisClient);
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
    // No provider-key table is consulted anymore — only the users plan lookup.
    expect(supabase.__mocks.from).toHaveBeenCalledTimes(1);
    expect(supabase.__mocks.from).toHaveBeenCalledWith('users');
  });

  it('fails OPEN (allows) with a warning when the token usage lookup errors', async () => {
    const svc = buildService(makeSupabase({ planRow: BASIC_PLAN_ROW }), prisma, redisClient);
    // Cache miss, then the DB sum blows up; the generation insert still succeeds.
    prisma.$queryRaw
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce([{ generations: 1 }]);

    await expect(svc.consumeGeneration(USER_ID)).resolves.toBeUndefined();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });
});

describe('EntitlementsService.assertCanCreateProject', () => {
  let redisClient: ReturnType<typeof fakeRedisClient>;
  let prisma: { $queryRaw: jest.Mock; user_usage: { upsert: jest.Mock; findUnique: jest.Mock } };

  beforeEach(() => {
    jest.clearAllMocks();
    redisClient = fakeRedisClient();
    // Token lookup (part of getUsage) answered from the cache.
    redisClient.__store.set(`usage:tokens:${USER_ID}:${period()}`, '0');
    prisma = {
      $queryRaw: jest.fn(),
      user_usage: { upsert: jest.fn(async () => ({})), findUnique: jest.fn(async () => null) },
    };
  });

  it('allows creation and consumes one monthly project slot when under both limits', async () => {
    const svc = buildService(makeSupabase({ planRow: BASIC_PLAN_ROW, projectsCount: 0 }), prisma, redisClient);
    prisma.$queryRaw.mockResolvedValue([{ projects_created: 1 }]);

    await expect(svc.assertCanCreateProject(USER_ID)).resolves.toBeUndefined();

    // Exactly one $queryRaw: the atomic monthly check-and-increment.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('throws 402 PLAN_LIMIT (quota "projects") when the monthly creation quota is exhausted', async () => {
    const svc = buildService(makeSupabase({ planRow: BASIC_PLAN_ROW, projectsCount: 0 }), prisma, redisClient);
    // Zero rows returned: the conditional UPDATE did not apply.
    prisma.$queryRaw.mockResolvedValue([]);

    const err = await svc.assertCanCreateProject(USER_ID).catch((e) => e);
    expect(err).toBeInstanceOf(PlanLimitException);
    expect(err.getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    expect(err.getResponse()).toMatchObject({
      success: false,
      code: 'PLAN_LIMIT',
      quota: 'projects',
      requiredPlan: 'standard',
    });
    expect(err.getResponse().message).toMatch(/monthly project creation limit/i);
  });

  it('points trial users at the basic plan when their monthly quota is exhausted', async () => {
    const svc = buildService(
      makeSupabase({ planRow: { subscribed: false, subscription_type: null }, projectsCount: 0 }),
      prisma,
      redisClient,
    );
    prisma.$queryRaw.mockResolvedValue([]);

    const err = await svc.assertCanCreateProject(USER_ID).catch((e) => e);
    expect(err).toBeInstanceOf(PlanLimitException);
    expect(err.getResponse()).toMatchObject({ quota: 'projects', requiredPlan: 'basic' });
    expect(err.getResponse().message).toMatch(/monthly project creation limit/i);
  });

  it('still enforces the total live-project cap (distinct message, no counter consumed)', async () => {
    // basic allows maxProjects 3 — simulate a user already at 3 live projects.
    const svc = buildService(makeSupabase({ planRow: BASIC_PLAN_ROW, projectsCount: 3 }), prisma, redisClient);

    const err = await svc.assertCanCreateProject(USER_ID).catch((e) => e);
    expect(err).toBeInstanceOf(PlanLimitException);
    expect(err.getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    expect(err.getResponse()).toMatchObject({ quota: 'projects', requiredPlan: 'standard' });
    expect(err.getResponse().message).toMatch(/in total/);
    // The monthly counter must NOT be touched once the total cap trips.
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('allows an unlimited plan (pro) without any monthly counter write', async () => {
    const supabase = makeSupabase({ planRow: { subscribed: true, subscription_type: 'pro' } });
    const svc = buildService(supabase, prisma, redisClient);

    await expect(svc.assertCanCreateProject(USER_ID)).resolves.toBeUndefined();

    // pro has neither a total cap nor a monthly cap: no project count, no increment.
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(supabase.__mocks.from).not.toHaveBeenCalledWith('projects');
  });
});
