// Sentry initialization. This module MUST be imported before anything else in
// main.ts so the SDK can instrument modules as they load.
//
// Env-gated: without SENTRY_DSN this is a complete no-op — the SDK is never
// initialized and every Sentry code path elsewhere stays inert.
import 'dotenv/config';
import * as Sentry from '@sentry/nestjs';

const dsn = process.env.SENTRY_DSN;

export const sentryEnabled = Boolean(dsn);

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? 'development',
    tracesSampleRate: 0.1,
  });
}

export { Sentry };
