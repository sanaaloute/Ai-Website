import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { RedisService } from './redis.service';

const DEFAULT_TTL_SECONDS = 24 * 60 * 60;
const KEY_PREFIX = 'idempotency:';
const LOCK_PREFIX = 'idempotency-lock:';
// Upper bound on how long a single process() execution may hold the lock.
// Generous because some callers (deploys) run for minutes; a crashed holder is
// released by this TTL instead of blocking the key forever.
const LOCK_TTL_MS = 5 * 60 * 1000;
// On contention, poll briefly for the in-flight request's stored result so
// double-clicks/retries get the same response instead of an error.
const WAIT_FOR_RESULT_MS = 10 * 1000;
const WAIT_POLL_MS = 200;

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(private readonly redis: RedisService) {}

  async process<T>(key: string, fn: () => Promise<T>, ttlSeconds = DEFAULT_TTL_SECONDS): Promise<T> {
    if (!key) {
      return fn();
    }

    const redisKey = `${KEY_PREFIX}${key}`;
    const client = this.redis.getClient();
    const cached = await client.get(redisKey);
    if (cached) {
      try {
        return JSON.parse(cached) as T;
      } catch (e) {
        this.logger.warn(`Failed to parse idempotency cache for ${key}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // Atomic check-then-act: only the first concurrent caller acquires the
    // lock and executes fn. Without this, duplicate requests arriving before
    // the result was cached both executed (double quota spend, double side
    // effects).
    const lockKey = `${LOCK_PREFIX}${key}`;
    const acquired = await client.set(lockKey, '1', 'PX', LOCK_TTL_MS, 'NX');
    if (!acquired) {
      const winner = await this.waitForResult<T>(redisKey);
      if (winner.found) {
        return winner.value as T;
      }
      throw new ConflictException('A request with this idempotency key is already in progress');
    }

    try {
      const result = await fn();
      try {
        await client.setex(redisKey, ttlSeconds, JSON.stringify(result));
      } catch (e) {
        this.logger.warn(`Failed to cache idempotency result for ${key}: ${e instanceof Error ? e.message : String(e)}`);
      }
      return result;
    } finally {
      // Release the lock even when fn throws (failures are not cached, so the
      // next caller may legitimately retry). Best-effort: the TTL is the
      // backstop if this delete is lost.
      await client.del(lockKey).catch(() => undefined);
    }
  }

  private async waitForResult<T>(redisKey: string): Promise<{ found: boolean; value?: T }> {
    const deadline = Date.now() + WAIT_FOR_RESULT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
      const cached = await this.redis.getClient().get(redisKey);
      if (cached) {
        try {
          return { found: true, value: JSON.parse(cached) as T };
        } catch {
          return { found: false };
        }
      }
    }
    return { found: false };
  }

  async complete<T>(key: string, data: T, ttlSeconds = DEFAULT_TTL_SECONDS): Promise<void> {
    if (!key) return;
    const redisKey = `${KEY_PREFIX}${key}`;
    try {
      await this.redis.getClient().setex(redisKey, ttlSeconds, JSON.stringify(data));
    } catch (e) {
      this.logger.warn(`Failed to cache idempotency result for ${key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const redisKey = `${KEY_PREFIX}${key}`;
    const cached = await this.redis.getClient().get(redisKey);
    if (!cached) return null;
    try {
      return JSON.parse(cached) as T;
    } catch {
      return null;
    }
  }
}
