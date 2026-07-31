import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { GlobalRateLimitGuard } from './global-rate-limit.guard';
import { RedisService } from '@/lib/redis.service';

/**
 * In-memory ioredis stand-in implementing the fixed-window INCR + EXPIRE
 * pipeline the guard uses (no real TTL — keys embed the minute bucket).
 */
function fakeRedis() {
  const counters = new Map<string, number>();
  const client = {
    pipeline: jest.fn(() => {
      const ops: Array<() => unknown> = [];
      const pipe = {
        incr(key: string) {
          ops.push(() => {
            const next = (counters.get(key) ?? 0) + 1;
            counters.set(key, next);
            return next;
          });
          return pipe;
        },
        expire(_key: string, _ttl: number) {
          ops.push(() => 1);
          return pipe;
        },
        async exec() {
          return ops.map((fn) => [null, fn()]);
        },
      };
      return pipe;
    }),
  };
  return { client, __counters: counters };
}

interface ReqOpts {
  path: string;
  method?: string;
  ip?: string;
}

function ctx({ path, method = 'GET', ip = '203.0.113.10' }: ReqOpts) {
  const req = { path, method, ip, socket: { remoteAddress: ip } };
  const res = { setHeader: jest.fn() };
  const context = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  return { context, res };
}

describe('GlobalRateLimitGuard', () => {
  const savedEnv = { ...process.env };
  let redis: ReturnType<typeof fakeRedis>;
  let guard: GlobalRateLimitGuard;

  beforeEach(() => {
    process.env = {
      ...savedEnv,
      RATE_LIMIT_GLOBAL_PER_MIN: '3',
      RATE_LIMIT_AUTH_PER_MIN: '2',
    };
    jest.clearAllMocks();
    redis = fakeRedis();
    guard = new GlobalRateLimitGuard({
      getClient: () => redis.client,
    } as unknown as RedisService);
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  it('allows requests under the limit', async () => {
    for (let i = 0; i < 3; i++) {
      await expect(guard.canActivate(ctx({ path: '/api/projects' }).context)).resolves.toBe(true);
    }
  });

  it('rejects over-limit requests with 429 and a Retry-After header', async () => {
    for (let i = 0; i < 3; i++) {
      await guard.canActivate(ctx({ path: '/api/projects' }).context);
    }

    const { context, res } = ctx({ path: '/api/projects' });
    const err = await guard.canActivate(context).catch((e) => e);

    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(err.getResponse()).toMatchObject({
      success: false,
      error: 'Too many requests. Please slow down.',
    });
    const retryAfter = res.setHeader.mock.calls.find(([name]) => name === 'Retry-After')?.[1];
    expect(typeof retryAfter).toBe('number');
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it('applies the stricter limit to auth routes, tracked separately', async () => {
    const signin = { path: '/api/auth/signin', method: 'POST' };
    // Auth limit is 2: the third POST must fail...
    await guard.canActivate(ctx(signin).context);
    await guard.canActivate(ctx(signin).context);
    const err = await guard.canActivate(ctx(signin).context).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);

    // ...while the same IP is still fine on a normal route (separate ':auth' key).
    await expect(guard.canActivate(ctx({ path: '/api/projects' }).context)).resolves.toBe(true);
  });

  it('skips /health probes without touching Redis', async () => {
    await expect(guard.canActivate(ctx({ path: '/health' }).context)).resolves.toBe(true);
    expect(redis.client.pipeline).not.toHaveBeenCalled();
  });

  it('fails open (allows) when Redis errors', async () => {
    redis.client.pipeline.mockImplementation(() => {
      throw new Error('redis down');
    });
    await expect(guard.canActivate(ctx({ path: '/api/projects' }).context)).resolves.toBe(true);
  });

  it('falls back to the default limit when the env var is not a positive integer', async () => {
    process.env.RATE_LIMIT_GLOBAL_PER_MIN = 'not-a-number';
    // Default is 300/min — far above these few requests, so all pass.
    for (let i = 0; i < 5; i++) {
      await expect(guard.canActivate(ctx({ path: '/api/projects' }).context)).resolves.toBe(true);
    }
  });
});
