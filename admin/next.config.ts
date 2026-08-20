import type { NextConfig } from "next";

// Share the single repo-root `.env`. A per-app `admin/.env.local` can still
// override individual keys.
try {
  process.loadEnvFile("../.env");
} catch {
  // root .env is optional (e.g. CI injects env directly)
}

const nextConfig: NextConfig = {
  output: "standalone",
  // Proxy /api/admin/* to the real backend. Production always sets
  // BACKEND_API_URL (compose injects http://backend:4000 and the Dockerfile
  // fails the build when it is empty); fall back to the local dev backend so
  // `npm run dev` works without the root .env carrying the key.
  async rewrites() {
    const backendUrl = process.env.BACKEND_API_URL || "http://localhost:4000";
    return [
      {
        source: "/api/admin/:path*",
        destination: `${backendUrl}/api/admin/:path*`,
      },
    ];
  },
};

export default nextConfig;
