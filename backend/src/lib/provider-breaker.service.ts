import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/lib/redis.service';
import { ProviderId } from '@/lib/llm-providers';

const BREAKER_KEY = (provider: string) => `llm:breaker:${provider}`;

/** Positive int env var, else the fallback (env.ts is frozen, so read process.env directly). */
function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Per-provider circuit breaker for the AI gateway failover loop, backed by
 * Redis so the state is shared across all worker processes.
 *
 * State lives in the hash `llm:breaker:{provider}`:
 *  - failures:    consecutive failed attempts (reset to 0 on success)
 *  - openedUntil: epoch ms until which the circuit is open
 *
 * After AI_BREAKER_THRESHOLD (default 3) consecutive failures the circuit
 * opens for AI_BREAKER_COOLDOWN_MS (default 60000) and the provider is
 * skipped in failover ordering. Once the cooldown elapses the next attempt
 * half-opens the circuit: a success closes it, any failure re-opens it
 * immediately because the failure count is still at the threshold.
 *
 * Every Redis operation is error-isolated: a Redis hiccup is logged and
 * treated as "no breaker" (closed circuit) so it can never break a generation.
 */
@Injectable()
export class ProviderBreakerService {
  private readonly logger = new Logger(ProviderBreakerService.name);

  constructor(private readonly redis: RedisService) {}

  private get threshold(): number {
    return envInt('AI_BREAKER_THRESHOLD', 3);
  }

  private get cooldownMs(): number {
    return envInt('AI_BREAKER_COOLDOWN_MS', 60_000);
  }

  /** True while the provider's circuit is open and the provider should be skipped. */
  async isOpen(provider: ProviderId): Promise<boolean> {
    try {
      const openedUntil = Number(await this.redis.getClient().hget(BREAKER_KEY(provider), 'openedUntil'));
      return Number.isFinite(openedUntil) && openedUntil > Date.now();
    } catch (e) {
      this.logger.warn(`breaker isOpen(${provider}) failed, treating as closed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  /** Reset the consecutive-failure counter and close the circuit. */
  async recordSuccess(provider: ProviderId): Promise<void> {
    try {
      await this.redis.getClient().hset(BREAKER_KEY(provider), 'failures', 0, 'openedUntil', 0);
    } catch (e) {
      this.logger.warn(`breaker recordSuccess(${provider}) failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * Count one failed attempt (request error, 5xx/429 response or stream
   * abort); opens the circuit once the failure threshold is reached.
   */
  async recordFailure(provider: ProviderId): Promise<void> {
    try {
      const key = BREAKER_KEY(provider);
      const failures = await this.redis.getClient().hincrby(key, 'failures', 1);
      if (failures >= this.threshold) {
        await this.redis.getClient().hset(key, 'openedUntil', Date.now() + this.cooldownMs);
        this.logger.warn(
          `circuit opened for provider ${provider} after ${failures} consecutive failures (cooldown ${this.cooldownMs}ms)`,
        );
      }
    } catch (e) {
      this.logger.warn(`breaker recordFailure(${provider}) failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
