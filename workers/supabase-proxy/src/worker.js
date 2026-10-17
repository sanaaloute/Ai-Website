// Reverse proxy for the platform's Supabase project.
//
// The Mac Mini's uplink TLS-filters *.supabase.co (SNI reset), which breaks
// server-side auth + storage. The backend's SUPABASE_URL points at this
// worker instead; the worker forwards each request to the real project host
// from Cloudflare's edge, where supabase.co is reachable. Browser traffic
// never touches this (platform auth flows through the Nest backend).
//
// Target is hardcoded — this is not an open proxy.
const TARGET_HOST = "kkbvlnvlpthzclvcjysh.supabase.co";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    url.protocol = "https:";
    url.hostname = TARGET_HOST;
    url.port = "";

    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.delete("cf-connecting-ip");
    headers.delete("cf-ipcountry");
    headers.delete("cf-ray");
    headers.delete("cf-visitor");
    headers.delete("x-forwarded-for");
    headers.delete("x-forwarded-proto");

    // Plain fetch() also passes WebSocket upgrades through (Supabase Realtime).
    return fetch(url.toString(), {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
      redirect: "manual",
    });
  },
};
