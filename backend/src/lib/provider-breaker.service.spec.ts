import { ProviderBreakerService } from './provider-breaker.service';
import { RedisService } from '@/lib/redis.service';
import { ProviderId } from '@/lib/llm-providers';

const PROVIDER: ProviderId = 'openrouter';
const KEY = `llm:breaker:${PROVIDER}`;

/** In-memory ioredis stand-in covering the hash commands the breaker uses. */
function fakeRedis() {
  const hashes = new Map<string, Record<string, string>>();
  const client = {
    hget: jest.fn(async (key: string, field: string) => hashes.get(key)?.[field] ?? null),
    hset: jest.fn(async (key: string, ...pairs: Array<string | number>) => {
      const hash = hashes.get(key) ?? {};
      for (let i = 0; i + 1 < pairs.length; i += 2) {
        hash[String(pairs[i])] = String(pairs[i + 1]);
      }
      hashes.set(key, hash);
      return pairs.length / 2;
    }),
    hincrby: jest.fn(async (key: string, field: string, by: number) => {
      const hash = hashes.get(key) ?? {};
      const next = (parseInt(hash[field] ?? '0', 10) || 0) + by;
      hash[field] = String(next);
      hashes.set(key, hash);
      return next;
    }),
  };
  return { client, __hashes: hashes };
}

describe('ProviderBreakerService', () => {
  const savedEnv = { ...process.env };
  let redis: ReturnType<typeof fakeRedis>;
  let svc: ProviderBreakerService;

  beforeEach(() => {
    process.env = { ...savedEnv };
    delete process.env.AI_BREAKER_THRESHOLD;
    delete process.env.AI_BREAKER_COOLDOWN_MS;
    jest.clearAllMocks();
    redis = fakeRedis();
    svc = new ProviderBreakerService({
      getClient: () => redis.client,
    } as unknown as RedisService);
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  it('stays closed below the failure threshold', async () => {
    await svc.recordFailure(PROVIDER);
    await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(false);
  });

  it('opens the circuit after the threshold (default 3) of consecutive failures', async () => {
    await svc.recordFailure(PROVIDER);
    await svc.recordFailure(PROVIDER);
    await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(true);
    expect(Number(redis.__hashes.get(KEY)?.openedUntil)).toBeGreaterThan(Date.now());
  });

  it('honors the AI_BREAKER_THRESHOLD env override', async () => {
    process.env.AI_BREAKER_THRESHOLD = '2';
    await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(false);
    await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(true);
  });

  it('half-opens (allows an attempt) once the cooldown has elapsed', async () => {
    for (let i = 0; i < 3; i++) await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(true);

    // Simulate the cooldown expiring by moving openedUntil into the past.
    redis.__hashes.get(KEY)!.openedUntil = String(Date.now() - 1);
    expect(await svc.isOpen(PROVIDER)).toBe(false);
  });

  it('re-opens immediately when the half-open attempt fails', async () => {
    for (let i = 0; i < 3; i++) await svc.recordFailure(PROVIDER);
    redis.__hashes.get(KEY)!.openedUntil = String(Date.now() - 1);

    // Failure count is still at the threshold, so one more failure re-opens.
    await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(true);
    expect(Number(redis.__hashes.get(KEY)?.openedUntil)).toBeGreaterThan(Date.now());
  });

  it('recordSuccess resets the failure counter and closes the circuit', async () => {
    for (let i = 0; i < 3; i++) await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(true);

    await svc.recordSuccess(PROVIDER);
    expect(redis.__hashes.get(KEY)).toMatchObject({ failures: '0', openedUntil: '0' });
    expect(await svc.isOpen(PROVIDER)).toBe(false);

    // Back to a clean slate: a single failure no longer trips the breaker.
    await svc.recordFailure(PROVIDER);
    expect(await svc.isOpen(PROVIDER)).toBe(false);
  });

  it('behaves as "no breaker" when Redis errors: closed circuit, never throws', async () => {
    redis.client.hget.mockRejectedValue(new Error('redis down'));
    redis.client.hset.mockRejectedValue(new Error('redis down'));
    redis.client.hincrby.mockRejectedValue(new Error('redis down'));

    expect(await svc.isOpen(PROVIDER)).toBe(false);
    await expect(svc.recordFailure(PROVIDER)).resolves.toBeUndefined();
    await expect(svc.recordSuccess(PROVIDER)).resolves.toBeUndefined();
  });
});
