/**
 * Deploy-provider detection (frontend-only).
 *
 * The backend deploys generated sites either to Vercel or to a self-hosted
 * "OpenHost" PaaS (DEPLOY_PROVIDER). No endpoint exposes the configured
 * provider, so we derive it from deploy/status payloads: an explicit
 * `provider` field wins when present; otherwise the deployed URL decides —
 * Vercel deploys always live on a `.vercel.app` domain, anything else is
 * treated as self-hosted.
 */
export type DeployProvider = 'vercel' | 'openhost' | 'unknown';

export type DeployProviderSource = {
  provider?: string | null;
  url?: string | null;
};

export function detectDeployProvider(source?: DeployProviderSource | string | null): DeployProvider {
  if (!source) return 'unknown';
  const { provider, url } =
    typeof source === 'string' ? { provider: undefined, url: source } : source;
  if (provider) {
    return provider.toLowerCase() === 'vercel' ? 'vercel' : 'openhost';
  }
  const host = (url || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '');
  if (!host) return 'unknown';
  return host === 'vercel.app' || host.endsWith('.vercel.app') ? 'vercel' : 'openhost';
}
