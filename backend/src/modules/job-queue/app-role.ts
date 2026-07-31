/**
 * Process role split for horizontal scaling.
 *
 * APP_ROLE=api     HTTP API only: no BullMQ workers, no sandbox-renewal cron.
 * APP_ROLE=worker  Background only: BullMQ processors + renewal cron, no HTTP
 *                  listener (see main-worker.ts).
 * APP_ROLE=all     (default) Current single-process behavior — everything on.
 *
 * Read straight from process.env (not env()) because module providers are
 * assembled at module-load time, before any validation chain runs.
 */
export type AppRole = 'api' | 'worker' | 'all';

export function getAppRole(): AppRole {
  const role = process.env.APP_ROLE?.trim().toLowerCase();
  if (role === 'api' || role === 'worker') return role;
  return 'all';
}

/** True when this process should host BullMQ processors and the renewal cron. */
export function runsWorker(): boolean {
  return getAppRole() !== 'api';
}
