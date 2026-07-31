import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RedisService } from './redis.service';

/**
 * How often buffered counter increments are flushed to Redis (INCRBY), so the
 * per-request hot path never waits on a Redis round trip.
 */
const FLUSH_INTERVAL_MS = 10_000;

/** Cache TTL for the SCAN-based active sandbox gauge. */
const SANDBOX_GAUGE_CACHE_MS = 30_000;

/** Redis keys (hashes) holding the flushed counter series. */
const REQUESTS_KEY = 'metrics:http_requests_total';
const DURATION_SUM_KEY = 'metrics:http_request_duration_ms_sum';
const DURATION_COUNT_KEY = 'metrics:http_request_duration_ms_count';

/** BullMQ (default `bull` prefix) keys for the agent-jobs queue. */
const QUEUE_WAIT_KEY = 'bull:agent-jobs:wait';
const QUEUE_ACTIVE_KEY = 'bull:agent-jobs:active';
const QUEUE_FAILED_KEY = 'bull:agent-jobs:failed';

/** Sandbox ownership registry pattern from SandboxStateService. */
const SANDBOX_OWNER_PATTERN = 'sandbox:owner:*';

interface HttpObservation {
  route: string;
  method: string;
  status: number;
  durationMs: number;
}

/**
 * Redis-backed metrics with a small in-memory buffer.
 *
 * Counters are accumulated locally and flushed to Redis hashes every 10s
 * (one pipelined write), so multiple pods share the same series and the
 * request path stays allocation-cheap. Gauges (BullMQ queue depth, active
 * sandboxes) are read from Redis lazily at scrape time.
 *
 * LLM token metrics are intentionally NOT exposed here: token usage is
 * tracked by the ai-gateway under per-job `llm:usage:*` keys which are too
 * granular for a scrape; surfacing them would require gateway changes.
 */
@Injectable()
export class MetricsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetricsService.name);

  /** Buffered deltas: hash field (label set) -> count / ms-sum. */
  private readonly pendingRequests = new Map<string, number>();
  private readonly pendingDurationSum = new Map<string, number>();
  private readonly pendingDurationCount = new Map<string, number>();

  private flushTimer: NodeJS.Timeout | null = null;
  private flushing = false;

  private sandboxGaugeCache: { value: number; at: number } | null = null;

  constructor(private readonly redis: RedisService) {}

  onModuleInit() {
    this.flushTimer = setInterval(() => {
      this.flush().catch((e) =>
        this.logger.warn(`Metrics flush failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref();
  }

  async onModuleDestroy() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      await this.flush();
    } catch {
      // Best-effort on shutdown.
    }
  }

  /** Records one HTTP request. Called from MetricsInterceptor; never throws. */
  recordHttpRequest(obs: HttpObservation): void {
    const requestLabels = `route="${obs.route}",method="${obs.method}",status="${obs.status}"`;
    const durationLabels = `route="${obs.route}",method="${obs.method}"`;
    this.pendingRequests.set(requestLabels, (this.pendingRequests.get(requestLabels) ?? 0) + 1);
    this.pendingDurationSum.set(durationLabels, (this.pendingDurationSum.get(durationLabels) ?? 0) + obs.durationMs);
    this.pendingDurationCount.set(durationLabels, (this.pendingDurationCount.get(durationLabels) ?? 0) + 1);
  }

  /** Flushes buffered counter deltas to Redis (single pipeline). */
  private async flush(): Promise<void> {
    if (this.flushing) return;
    if (
      this.pendingRequests.size === 0 &&
      this.pendingDurationSum.size === 0 &&
      this.pendingDurationCount.size === 0
    ) {
      return;
    }
    this.flushing = true;
    const requests = new Map(this.pendingRequests);
    const durationSum = new Map(this.pendingDurationSum);
    const durationCount = new Map(this.pendingDurationCount);
    this.pendingRequests.clear();
    this.pendingDurationSum.clear();
    this.pendingDurationCount.clear();

    try {
      const pipeline = this.redis.getClient().pipeline();
      for (const [field, delta] of requests) pipeline.hincrby(REQUESTS_KEY, field, delta);
      for (const [field, delta] of durationSum) pipeline.hincrbyfloat(DURATION_SUM_KEY, field, delta);
      for (const [field, delta] of durationCount) pipeline.hincrby(DURATION_COUNT_KEY, field, delta);
      await pipeline.exec();
    } catch (e) {
      // Re-buffer so a transient Redis outage does not lose samples.
      for (const [field, delta] of requests) {
        this.pendingRequests.set(field, (this.pendingRequests.get(field) ?? 0) + delta);
      }
      for (const [field, delta] of durationSum) {
        this.pendingDurationSum.set(field, (this.pendingDurationSum.get(field) ?? 0) + delta);
      }
      for (const [field, delta] of durationCount) {
        this.pendingDurationCount.set(field, (this.pendingDurationCount.get(field) ?? 0) + delta);
      }
      throw e;
    } finally {
      this.flushing = false;
    }
  }

  /** Renders the full Prometheus text exposition (version 0.0.4). */
  async render(): Promise<string> {
    // Include anything buffered locally that has not been flushed yet.
    await this.flush();

    const client = this.redis.getClient();
    const [requests, durationSum, durationCount] = await Promise.all([
      client.hgetall(REQUESTS_KEY),
      client.hgetall(DURATION_SUM_KEY),
      client.hgetall(DURATION_COUNT_KEY),
    ]);

    const lines: string[] = [];

    lines.push('# HELP http_requests_total Total HTTP requests handled.');
    lines.push('# TYPE http_requests_total counter');
    for (const [labels, value] of Object.entries(requests)) {
      lines.push(`http_requests_total{${labels}} ${value}`);
    }

    lines.push('# HELP http_request_duration_ms_sum Total HTTP request duration in milliseconds.');
    lines.push('# TYPE http_request_duration_ms_sum counter');
    for (const [labels, value] of Object.entries(durationSum)) {
      lines.push(`http_request_duration_ms_sum{${labels}} ${value}`);
    }
    lines.push('# HELP http_request_duration_ms_count HTTP requests observed for duration tracking.');
    lines.push('# TYPE http_request_duration_ms_count counter');
    for (const [labels, value] of Object.entries(durationCount)) {
      lines.push(`http_request_duration_ms_count{${labels}} ${value}`);
    }

    const queue = await this.getQueueDepths();
    lines.push('# HELP bullmq_queue_jobs Job counts for the agent-jobs BullMQ queue.');
    lines.push('# TYPE bullmq_queue_jobs gauge');
    for (const [state, value] of Object.entries(queue)) {
      lines.push(`bullmq_queue_jobs{queue="agent-jobs",state="${state}"} ${value}`);
    }

    const sandboxes = await this.getActiveSandboxCount();
    lines.push('# HELP active_sandboxes Sandboxes with a live ownership registry entry.');
    lines.push('# TYPE active_sandboxes gauge');
    lines.push(`active_sandboxes ${sandboxes}`);

    return lines.join('\n') + '\n';
  }

  private async getQueueDepths(): Promise<Record<'waiting' | 'active' | 'failed', number>> {
    try {
      const client = this.redis.getClient();
      const [waiting, active, failed] = await Promise.all([
        client.llen(QUEUE_WAIT_KEY),
        client.scard(QUEUE_ACTIVE_KEY),
        client.scard(QUEUE_FAILED_KEY),
      ]);
      return { waiting, active, failed };
    } catch (e) {
      this.logger.warn(`Queue depth read failed: ${e instanceof Error ? e.message : String(e)}`);
      return { waiting: 0, active: 0, failed: 0 };
    }
  }

  /** SCAN-count of sandbox:owner:* keys, cached for 30s to keep scrapes cheap. */
  private async getActiveSandboxCount(): Promise<number> {
    if (this.sandboxGaugeCache && Date.now() - this.sandboxGaugeCache.at < SANDBOX_GAUGE_CACHE_MS) {
      return this.sandboxGaugeCache.value;
    }
    let count = 0;
    try {
      const client = this.redis.getClient();
      let cursor = '0';
      do {
        const [next, keys] = await client.scan(cursor, 'MATCH', SANDBOX_OWNER_PATTERN, 'COUNT', 200);
        cursor = next;
        count += keys.length;
      } while (cursor !== '0');
    } catch (e) {
      this.logger.warn(`Sandbox gauge scan failed: ${e instanceof Error ? e.message : String(e)}`);
      // Keep serving the previous value (or 0) on failure.
      return this.sandboxGaugeCache?.value ?? 0;
    }
    this.sandboxGaugeCache = { value: count, at: Date.now() };
    return count;
  }
}
