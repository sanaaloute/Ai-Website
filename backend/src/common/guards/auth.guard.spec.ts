import { ExecutionContext, UnauthorizedException } from '@nestjs/common';

const mockVerifyAccessToken = jest.fn();

// AuthGuard constructs SupabaseJwtService internally (new SupabaseJwtService(supabase),
// not via DI), so the module itself must be mocked to control token verification.
jest.mock('@/lib/supabase-jwt.service', () => ({
  SupabaseJwtService: jest.fn().mockImplementation(() => ({
    verifyAccessToken: mockVerifyAccessToken,
  })),
}));

import { AuthGuard } from './auth.guard';
import { SupabaseService } from '@/lib/supabase.service';
import { RedisService } from '@/lib/redis.service';
import { PrismaService } from '@/lib/prisma.service';
import { resetEnvCache } from '@/config/env';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  E2B_API_KEY: 'e2b-key',
  REDIS_URL: 'redis://localhost:6379',
};

function ctx(req: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

/** Chainable stand-in for supabase.admin.from('users').select('id').eq(...).maybeSingle(). */
function supabaseWithProfile(profile: { id: string } | null) {
  const maybeSingle = jest.fn(async () => ({ data: profile, error: null }));
  const eq = jest.fn(() => ({ maybeSingle }));
  const select = jest.fn(() => ({ eq }));
  const from = jest.fn(() => ({ select }));
  return { admin: { from }, __mocks: { from, select, eq, maybeSingle } };
}

function fakeRedisClient() {
  return {
    get: jest.fn(async () => null as string | null),
    set: jest.fn(async () => 'OK'),
  };
}

describe('AuthGuard', () => {
  const savedEnv = { ...process.env };
  let redisClient: ReturnType<typeof fakeRedisClient>;
  let supabase: ReturnType<typeof supabaseWithProfile>;
  let prisma: { users: { findUnique: jest.Mock } };
  let guard: AuthGuard;

  const user = { id: 'u1', email: 'u1@example.com' };
  const bearerReq = { headers: { authorization: 'Bearer good-token' } };

  beforeEach(() => {
    process.env = { ...savedEnv, ...BASE_ENV };
    resetEnvCache();
    jest.clearAllMocks();
    redisClient = fakeRedisClient();
    supabase = supabaseWithProfile({ id: 'u1' });
    prisma = { users: { findUnique: jest.fn(async () => ({ id: 'u1' })) } };
    guard = new AuthGuard(
      supabase as unknown as SupabaseService,
      { getClient: () => redisClient } as unknown as RedisService,
      prisma as unknown as PrismaService,
    );
    delete process.env.LOCAL_POSTGRES;
  });

  afterAll(() => {
    process.env = savedEnv;
    resetEnvCache();
  });

  it('sets request.user and allows a valid token with a cached profile', async () => {
    mockVerifyAccessToken.mockResolvedValue(user);
    redisClient.get.mockResolvedValue('1');

    const req = { ...bearerReq };
    await expect(guard.canActivate(ctx(req))).resolves.toBe(true);

    expect((req as { user?: unknown }).user).toBe(user);
    expect(mockVerifyAccessToken).toHaveBeenCalledWith('good-token');
  });

  it('profile-cache hit skips the PostgREST users query', async () => {
    mockVerifyAccessToken.mockResolvedValue(user);
    redisClient.get.mockResolvedValue('1');

    await guard.canActivate(ctx({ ...bearerReq }));

    expect(supabase.__mocks.from).not.toHaveBeenCalled();
    expect(redisClient.set).not.toHaveBeenCalled();
  });

  it('profile-cache miss queries PostgREST and caches the positive result', async () => {
    mockVerifyAccessToken.mockResolvedValue(user);
    redisClient.get.mockResolvedValue(null);

    await expect(guard.canActivate(ctx({ ...bearerReq }))).resolves.toBe(true);

    expect(supabase.__mocks.from).toHaveBeenCalledWith('users');
    expect(supabase.__mocks.eq).toHaveBeenCalledWith('id', 'u1');
    expect(redisClient.set).toHaveBeenCalledWith('auth:profile:u1', '1', 'EX', 60);
  });

  it('rejects an invalid token with 401 { success:false, error:"Invalid session" }', async () => {
    mockVerifyAccessToken.mockResolvedValue(null);

    const err = await guard.canActivate(ctx({ ...bearerReq })).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getStatus()).toBe(401);
    expect((err as UnauthorizedException).getResponse()).toEqual({
      success: false,
      error: 'Invalid session',
    });
  });

  it('rejects a request without any token', async () => {
    const err = await guard.canActivate(ctx({ headers: {} })).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toEqual({
      success: false,
      error: 'Unauthorized',
    });
    expect(mockVerifyAccessToken).not.toHaveBeenCalled();
  });

  it('rejects a valid token whose profile row is gone', async () => {
    mockVerifyAccessToken.mockResolvedValue(user);
    redisClient.get.mockResolvedValue(null);
    supabase = supabaseWithProfile(null);
    guard = new AuthGuard(
      supabase as unknown as SupabaseService,
      { getClient: () => redisClient } as unknown as RedisService,
      prisma as unknown as PrismaService,
    );

    const err = await guard.canActivate(ctx({ ...bearerReq })).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toEqual({
      success: false,
      error: 'User no longer exists',
    });
  });

  it('falls back to the DB lookup when the profile cache read fails', async () => {
    mockVerifyAccessToken.mockResolvedValue(user);
    redisClient.get.mockRejectedValue(new Error('redis down'));

    await expect(guard.canActivate(ctx({ ...bearerReq }))).resolves.toBe(true);
    expect(supabase.__mocks.from).toHaveBeenCalledWith('users');
  });

  it('extracts the token from the access-token cookie when no Bearer header', async () => {
    mockVerifyAccessToken.mockResolvedValue(user);
    redisClient.get.mockResolvedValue('1');

    const req = { headers: { cookie: 'lc_access_token=cookie-token; other=1' } };
    await expect(guard.canActivate(ctx(req))).resolves.toBe(true);
    expect(mockVerifyAccessToken).toHaveBeenCalledWith('cookie-token');
  });

  it('checks local PostgreSQL for the profile in local mode', async () => {
    process.env.LOCAL_POSTGRES = 'true';
    mockVerifyAccessToken.mockResolvedValue(user);

    await expect(guard.canActivate(ctx({ ...bearerReq }))).resolves.toBe(true);

    expect(prisma.users.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { id: true },
    });
    expect(supabase.__mocks.from).not.toHaveBeenCalled();
  });
});
