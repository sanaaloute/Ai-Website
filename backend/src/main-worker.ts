import './instrument';
import 'dotenv/config';

import os from 'node:os';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { AppModule } from './app.module';
import { resetEnvCache } from './config/env';
import { getAppRole } from './modules/job-queue/app-role';

/**
 * Background worker entrypoint (APP_ROLE=worker).
 *
 * Boots the same AppModule as the API but as an application context — no HTTP
 * listener, no CORS/pipes setup. What actually runs here is driven by
 * APP_ROLE (see modules/job-queue/app-role.ts): BullMQ processors are only
 * registered when the role allows it, and the sandbox-renewal cron only starts
 * in worker/all roles. Controllers/providers still instantiate (they are
 * harmless without a listener), which keeps DI identical to the API process.
 */
async function bootstrap() {
  resetEnvCache();
  const logger = new Logger('WorkerBootstrap');

  if (getAppRole() === 'api') {
    // Misconfiguration guard: an api-role process has no background work and
    // would idle forever here, hiding the mistake.
    throw new Error('main-worker started with APP_ROLE=api — use dist/main for the API process');
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    // The worker bootstraps its own BullMQ consumers; the API process may log
    // its own startup noise. Keep defaults otherwise.
  });
  app.enableShutdownHooks();

  // Liveness heartbeat for the container healthcheck: scripts/worker-healthcheck.mjs
  // SCANs worker:heartbeat:* and is healthy while a timestamp is fresher than
  // 45s. The key self-expires (EX 60) if this process dies without cleanup.
  const heartbeatRedis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379/0', {
    maxRetriesPerRequest: 1,
  });
  const heartbeatKey = `worker:heartbeat:${os.hostname()}`;
  const beat = () =>
    heartbeatRedis
      .set(heartbeatKey, new Date().toISOString(), 'EX', 60)
      .catch((err: unknown) => logger.warn(`Heartbeat write failed: ${String(err)}`));
  void beat();
  const heartbeatTimer = setInterval(beat, 15_000);

  const shutdown = (signal: string) => {
    logger.log(`Received ${signal}; closing worker (BullMQ drains in-flight jobs)...`);
    clearInterval(heartbeatTimer);
    heartbeatRedis.disconnect();
    void app.close().then(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  logger.log(`AI-Website worker running (APP_ROLE=${getAppRole()})`);
}

bootstrap();
