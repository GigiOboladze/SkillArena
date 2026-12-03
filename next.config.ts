import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Academic Reports (src/lib/reports/pdf) render PDFs with pdfkit on the
  // server. Loaded as a plain Node module rather than bundled: it is large,
  // server-only, and reads its own data files at runtime.
  serverExternalPackages: ["pdfkit"],
  experimental: {
    serverActions: {
      // Default is 1MB - too small for a bug report with 2 screenshots
      // (capped at 3MB each server-side in src/lib/bug-reports.ts).
      bodySizeLimit: "8mb",
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Don't leak the current URL to third parties. This matters here
          // beyond the usual reasons: admin URLs embed student ids, and a
          // same-origin-only referrer keeps those out of any external request
          // made from an admin page.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // The app is never meant to be framed; this blocks clickjacking of
          // the admin surface and the live-game controls.
          { key: "X-Frame-Options", value: "DENY" },
          // Stop browsers from MIME-sniffing. Relevant for
          // /attachments/[id], which streams user-uploaded image bytes with a
          // server-determined Content-Type (magic-byte sniffed, see
          // src/lib/bug-reports.ts) - sniffing could otherwise reinterpret
          // one of those as something executable.
          { key: "X-Content-Type-Options", value: "nosniff" },
          // No feature of this app uses these.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // Versioned, pre-resized brand assets (see ArenaPointIcon) - safe to
        // cache forever because a change ships under a new file name.
        source: "/brand/:file(.*\\.v\\d+\\.webp)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // ArenaPets artwork: versioned file names (lib/arenapets/catalog.ts ART_VERSION).
        source: "/images/arenapets/:pet/:file(.*\\.v\\d+\\.webp)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
