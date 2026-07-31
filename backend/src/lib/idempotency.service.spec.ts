import { IdempotencyService } from './idempotency.service';
import { RedisService } from './redis.service';

/** Minimal in-memory ioredis stand-in covering the commands the service uses. */
function fakeRedis() {
  const store = new Map<string, string>();
  return {
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    }),
    setex: jest.fn(async (key: string, _ttl: number, value: string) => {
      store.set(key, value);
      return 'OK';
    }),
    del: jest.fn(async (key: string) => {
      store.delete(key);
      return 1;
    }),
    __store: store,
  };
}

describe('IdempotencyService', () => {
  let client: ReturnType<typeof fakeRedis>;
  let svc: IdempotencyService;

  beforeEach(() => {
    client = fakeRedis();
    svc = new IdempotencyService({ getClient: () => client } as unknown as RedisService);
  });

  it('executes fn and caches the result for subsequent calls', async () => {
    const fn = jest.fn(async () => ({ ok: true }));
    const first = await svc.process('k1', fn);
    const second = await svc.process('k1', fn);
    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs fn only once under concurrent duplicate requests', async () => {
    const fn = jest.fn(
      () => new Promise<string>((resolve) => setTimeout(() => resolve('winner-result'), 300)),
    );
    const loser = jest.fn(async () => 'loser-result');

    const [a, b] = await Promise.all([svc.process('k2', fn), svc.process('k2', loser)]);
    expect(a).toBe('winner-result');
    expect(b).toBe('winner-result');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(loser).not.toHaveBeenCalled();
  }, 15000);

  it('releases the lock when fn throws so a retry can execute', async () => {
    const failing = jest.fn(async () => {
      throw new Error('boom');
    });
    await expect(svc.process('k3', failing)).rejects.toThrow('boom');

    const retry = jest.fn(async () => 'recovered');
    await expect(svc.process('k3', retry)).resolves.toBe('recovered');
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('bypasses all caching when the key is empty', async () => {
    const fn = jest.fn(async () => 1);
    await svc.process('', fn);
    await svc.process('', fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
