#!/usr/bin/env node
/**
 * Docker healthcheck for the BullMQ worker container (see docker-compose.yml,
 * service `worker`). The worker process (dist/main-worker) writes
 * `worker:heartbeat:{hostname}` = ISO timestamp every 15s with EX 60. This
 * script SCANs `worker:heartbeat:*` and is healthy when at least one timestamp
 * is fresher than 45s (so a hung event loop or dead process fails within ~1
 * minute). Exits 1 on any Redis error or when no fresh heartbeat exists.
 *
 * Only dependency: ioredis (already in the production image).
 * Env: REDIS_URL (defaults to redis://localhost:6379/0).
 */

import Redis from 'ioredis';

const MAX_AGE_MS = 45_000;

async function main() {
  const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379/0', {
    lazyConnect: true,
    connectTimeout: 5_000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null, // no reconnects — a failed check should exit fast
  });
  try {
    await redis.connect();
    const now = Date.now();
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', 'worker:heartbeat:*', 'COUNT', 100);
      cursor = next;
      for (const key of keys) {
        const ts = Date.parse((await redis.get(key)) ?? '');
        if (!Number.isNaN(ts) && now - ts < MAX_AGE_MS) {
          process.exitCode = 0;
          return;
        }
      }
    } while (cursor !== '0');
    console.error('worker-healthcheck: no fresh worker:heartbeat:* key');
    process.exitCode = 1;
  } catch (err) {
    console.error(`worker-healthcheck: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    redis.disconnect();
  }
}

await main();
