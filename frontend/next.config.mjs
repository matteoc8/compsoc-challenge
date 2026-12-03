/** @type {import('next').NextConfig} */
const backend = process.env.BACKEND_URL || "http://localhost:8000";

const nextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true }, // type-checking still runs (npm run typecheck)
  // Caddy (or run_local.py's proxy) routes /api and /ws to the backend before Next sees them.
  // This rewrite is for opening Next directly (port 3000): REST works; WebSockets need the proxy.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
  // The admin pages used to live under /teacher; keep old bookmarks working.
  async redirects() {
    return [{ source: "/teacher/:path*", destination: "/admin/:path*", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;
