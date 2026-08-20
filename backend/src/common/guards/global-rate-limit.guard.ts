import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Request, Response } from 'express';
import { RedisService } from '@/lib/redis.service';

const WINDOW_SECONDS = 60;

/** Paths excluded from IP rate limiting (health probes). */
const EXCLUDED_PATHS = new Set(['/health', '/live', '/ready']);

/**
 * Stricter per-IP limits for credential endpoints (POST only). The legacy
 * reset route exists both as /api/reset and /api/auth/reset depending on the
 * client version, so both are listed.
 */
const AUTH_LIMITED_ROUTES = new Set([
  'POST /api/auth/signin',
  'POST /api/auth/signup',
  'POST /api/auth/reset-password',
  'POST /api/auth/update-password',
  'POST /api/auth/reset',
  'POST /api/reset',
]);

function parseLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Global per-IP rate limiter: fixed-window counters in Redis, keyed per
 * client IP and minute (`rl:ip:{ip}:{minute}`).
 *
 * Defaults: 300 req/min per IP globally (RATE_LIMIT_GLOBAL_PER_MIN), and
 * 10 req/min per IP on auth endpoints (RATE_LIMIT_AUTH_PER_MIN).
 *
 * Fail-open: if Redis is unavailable the request is allowed and a warning is
 * logged. Failing closed would take the whole API down on a Redis blip, which
 * is worse than a brief window without throttling (nginx limit_req still
 * applies upstream).
 */
@Injectable()
export class GlobalRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(GlobalRateLimitGuard.name);

  constructor(private readonly redisService: RedisService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();

    if (EXCLUDED_PATHS.has(req.path)) {
      return true;
    }

    // main.ts sets 'trust proxy', 1, so req.ip already honors the first
    // X-Forwarded-For hop set by our nginx.
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';

    const routeKey = `${req.method} ${req.path}`;
    const isAuthRoute = AUTH_LIMITED_ROUTES.has(routeKey);
    const limit = isAuthRoute
      ? parseLimit('RATE_LIMIT_AUTH_PER_MIN', 10)
      : parseLimit('RATE_LIMIT_GLOBAL_PER_MIN', 300);

    const minute = Math.floor(Date.now() / (WINDOW_SECONDS * 1000));
    const key = `rl:ip:${ip}:${minute}${isAuthRoute ? ':auth' : ''}`;

    let count: number;
    try {
      const redis = this.redisService.getClient();
      const pipeline = redis.pipeline();
      pipeline.incr(key);
      pipeline.expire(key, WINDOW_SECONDS);
      const results = await pipeline.exec();
      count = (results?.[0]?.[1] as number) ?? 0;
    } catch (err) {
      this.logger.warn(`Rate limit check failed (allowing request): ${err instanceof Error ? err.message : err}`);
      return true;
    }

    if (count > limit) {
      const retryAfterSeconds = WINDOW_SECONDS - (Math.floor(Date.now() / 1000) % WINDOW_SECONDS);
      res.setHeader('Retry-After', retryAfterSeconds);
      throw new HttpException(
        {
          success: false,
          error: 'Too many requests. Please slow down.',
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
