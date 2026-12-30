import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { SupabaseService } from '@/lib/supabase.service';
import { SupabaseJwtService } from '@/lib/supabase-jwt.service';
import { RedisService } from '@/lib/redis.service';
import { env, isLocalPostgresEnabled } from '@/config/env';
import { RequestWithUser } from '@/types';
import { PrismaService } from '@/lib/prisma.service';

/** How long a positive "profile row exists" result is cached in Redis. */
const PROFILE_CACHE_TTL_SECONDS = 60;

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);
  private readonly jwtService: SupabaseJwtService;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly redisService: RedisService,
    private readonly prisma: PrismaService,
  ) {
    // Instantiated directly (not via DI) because CoreModule is the only global
    // provider registry and this keeps the change scoped to the guards.
    this.jwtService = new SupabaseJwtService(supabase);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithUser>();
    const token = this.extractToken(req);

    if (!token) {
      throw new UnauthorizedException({ success: false, error: 'Unauthorized' });
    }

    // Verified locally (JWKS / legacy HS256) when possible, with a network
    // fallback to Supabase inside SupabaseJwtService.
    const user = await this.jwtService.verifyAccessToken(token);
    if (!user) {
      throw new UnauthorizedException({ success: false, error: 'Invalid session' });
    }

    // Ensure the user profile still exists. If an admin deleted the account,
    // the JWT may still be technically valid until expiry, but the profile is gone.
    // Positive results are cached briefly in Redis; misses/absences are not cached.
    const profileExists = await this.checkProfileExists(user.id);
    if (!profileExists) {
      throw new UnauthorizedException({ success: false, error: 'User no longer exists' });
    }

    req.user = user;
    return true;
  }

  private async checkProfileExists(userId: string): Promise<boolean> {
    const cacheKey = `auth:profile:${userId}`;

    try {
      const cached = await this.redisService.getClient().get(cacheKey);
      if (cached) {
        return true;
      }
    } catch (err) {
      this.logger.warn(`Profile cache read failed: ${err instanceof Error ? err.message : err}`);
    }

    if (isLocalPostgresEnabled()) {
      const profile = await this.prisma.users.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!profile) return false;
      try {
        await this.redisService.getClient().set(cacheKey, '1', 'EX', PROFILE_CACHE_TTL_SECONDS);
      } catch {
        // Cache write failure is non-fatal.
      }
      return true;
    }

    const { data: profile, error: profileError } = await this.supabase.admin
      .from('users')
      .select('id')
      .eq('id', userId)
      .maybeSingle();

    if (profileError || !profile) {
      return false;
    }

    try {
      await this.redisService.getClient().set(cacheKey, '1', 'EX', PROFILE_CACHE_TTL_SECONDS);
    } catch (err) {
      this.logger.warn(`Profile cache write failed: ${err instanceof Error ? err.message : err}`);
    }

    return true;
  }

  private extractToken(req: RequestWithUser): string | undefined {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7);
    }

    const cookies = req.headers['cookie'];
    if (!cookies) return undefined;

    const e = env();
    const names = [e.accessTokenCookieName, 'sb-access-token', 'supabase-auth-token'];
    for (const name of names) {
      const match = cookies.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      if (match) return decodeURIComponent(match[1]);
    }

    return undefined;
  }
}
