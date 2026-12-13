import type { NextConfig } from "next";

// Semua request /api/* diteruskan ke FastAPI, sehingga browser hanya berbicara dengan satu origin
// (cookie httpOnly SameSite=Lax bekerja tanpa CORS).
// API_ORIGIN dibaca saat BUILD (rewrites dibekukan ke routes manifest). Di Vercel wajib diisi di
// Project Settings > Environment Variables sebelum build, misalnya https://jlpt-api.onrender.com
if (process.env.VERCEL && !process.env.API_ORIGIN) {
  throw new Error("API_ORIGIN wajib diisi untuk build di Vercel (URL backend FastAPI)");
}
const API_ORIGIN = (process.env.API_ORIGIN ?? "http://localhost:8000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  output: "standalone",
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Domain lama dialihkan permanen ke domain MANABI agar link lama tetap jalan dan Google pindah alamat.
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "jlpt.nexstudio.id" }],
        destination: "https://manabi.nexstudio.id/:path*",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
            : []),
        ],
      },
    ];
  },
};

export default nextConfig;
