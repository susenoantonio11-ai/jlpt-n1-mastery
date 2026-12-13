import { NextResponse, type NextRequest } from "next/server";

// Pengecekan OPTIMISTIS saja (hanya keberadaan cookie penanda sesi). Otorisasi sebenarnya
// dilakukan backend FastAPI di setiap request API.
const PUBLIC_PATHS = ["/login", "/register"];

// Rahasia bersama dengan backend (server-only, JANGAN diberi prefix NEXT_PUBLIC_). Ditempelkan ke setiap
// request /api/* yang diteruskan ke FastAPI lewat rewrites di next.config.ts, sehingga backend
// menolak akses langsung yang tidak melewati frontend.
const PROXY_SECRET_HEADER = "x-proxy-secret";
const CLIENT_IP_HEADER = "x-client-ip";

function forwardApi(request: NextRequest) {
  const headers = new Headers(request.headers);
  // Jangan percaya nilai kiriman browser
  headers.delete(PROXY_SECRET_HEADER);
  headers.delete(CLIENT_IP_HEADER);
  const secret = process.env.PROXY_SHARED_SECRET;
  if (secret) headers.set(PROXY_SECRET_HEADER, secret);
  // IP pengunjung untuk rate limit di backend. Vercel dan Caddy menimpa X-Forwarded-For dengan IP asli,
  // jadi entri pertama bisa dipercaya di sini.
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  return NextResponse.next({ request: { headers } });
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/api" || pathname.startsWith("/api/")) return forwardApi(request);

  const hasSession = request.cookies.has("jlpt_session");
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (!hasSession && !isPublic) {
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  if (hasSession && (isPublic || pathname === "/")) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/api/:path*",
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|webp|avif|ico|webmanifest|json)$).*)",
      // Prefetch tidak di-redirect: halaman app tidak memuat data sensitif di payload RSC
      // (semua data diambil lewat API yang diotorisasi backend).
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
