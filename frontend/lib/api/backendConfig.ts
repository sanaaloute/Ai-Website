/**
 * Backend API configuration.
 * The external backend URL is set via NEXT_PUBLIC_BACKEND_URL.
 * All API calls are routed to this backend instead of local Next.js API routes.
 */

export function getBackendUrl(): string {
  const url = process.env.NEXT_PUBLIC_BACKEND_URL?.trim();
  // Unset means same-origin — the intended production layout (nginx proxies
  // /api to the backend), so it is not warning-worthy.
  if (!url) {
    return '';
  }
  return url.replace(/\/$/, '');
}

export function backendApiUrl(path: string): string {
  const base = getBackendUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}
