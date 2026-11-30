/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true
  },
  outputFileTracingExcludes: {
    // CCTV & static pages never use SQLite fallback (pantau-nusantara.sqlite)
    "/api/cameras": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/api/cameras/[id]": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/api/provinces": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/api/cities": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/api/sources": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/api/stats": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/api/health": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/api/proxy": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/kamera": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/kamera/[province]": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/kamera/[province]/[id]": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    "/about": ["./data/pantau-nusantara.sqlite", "**/data/pantau-nusantara.sqlite*"],
    // Non-CCTV UNRAS & BI Office routes never call getDataStore() / cameras.json
    "/api/bi-offices": ["./data/cameras.json"],
    "/api/bi-offices/audit": ["./data/cameras.json"],
    "/api/protests/stats": ["./data/cameras.json"],
    "/api/protests/sync-logs": ["./data/cameras.json"],
    "/api/protests/[id]/sync-status": ["./data/cameras.json"],
    "/api/protests/points/[pointId]/elements": ["./data/cameras.json"],
    "/api/protests/points/[pointId]/observations": ["./data/cameras.json"],
    "/api/integrations/unras/manual-trigger": ["./data/cameras.json"],
    "/api/integrations/unras/outbound-worker": ["./data/cameras.json"]
  },
  async headers() {
    return [
      {
        source: "/assets/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable"
          }
        ]
      },
      {
        source: "/:file(favicon\\.ico|favicon-16x16\\.png|favicon-32x32\\.png|apple-touch-icon\\.png|icon-192\\.png|icon-512\\.png)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable"
          }
        ]
      }
    ];
  }
};

export default nextConfig;
