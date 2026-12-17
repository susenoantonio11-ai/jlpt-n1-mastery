import { issueSignedToken, presignUrl } from "@vercel/blob";
import { NextResponse } from "next/server";

// File sumber untuk worker transkripsi di VPS (pola push + callback, lihat ai-worker/).
// Worker memanggil GET /api/worker-media?job=<id> dengan Authorization: Bearer <AI_WORKER_CALLBACK_TOKEN>.
// Backend memeriksa token dan status job, lalu route ini mengalihkan ke URL Blob bertanda tangan berumur
// pendek. Dengan begitu worker tidak memegang token Blob, dan URL dibuat tepat saat diunduh (tidak bisa
// kedaluwarsa di antrean). Route statis (bukan /api/[x]) karena rewrite /api/* ke FastAPI diperiksa
// sebelum route dinamis.
const API_ORIGIN = (process.env.API_ORIGIN ?? "http://localhost:8000").replace(/\/$/, "");
const TTL_MS = 2 * 60 * 60 * 1000;

type Location = { storage_backend: string; storage_key: string; mime_type: string | null; url?: string | null };

function fail(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request): Promise<NextResponse> {
  const job = new URL(request.url).searchParams.get("job") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(job)) return fail(404, "not_found", "Job tidak ditemukan");
  const auth = request.headers.get("authorization");
  if (!auth) return fail(401, "unauthorized", "Token worker tidak valid");
  const headers: Record<string, string> = { authorization: auth };
  if (process.env.PROXY_SHARED_SECRET) headers["x-proxy-secret"] = process.env.PROXY_SHARED_SECRET;
  const res = await fetch(`${API_ORIGIN}/api/v1/internal/transcriptions/${job}/locate`, { headers, cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    return NextResponse.json(body ?? { error: { code: "error", message: "Media tidak tersedia" } }, { status: res.status });
  }
  const loc = (await res.json()) as Location;
  if (loc.storage_backend === "s3") {
    // Object storage VPS Awan: backend sudah memeriksa hak akses dan membuat URL GET bertanda tangan
    // berumur pendek ke host publik bucket. Bucket tetap private.
    if (!loc.url) return NextResponse.json({ error: { code: "media_unavailable", message: "Gagal membuka file media" } }, { status: 502 });
    const out = NextResponse.redirect(loc.url, 302);
    out.headers.set("Cache-Control", "private, no-store");
    return out;
  }
  if (loc.storage_backend === "local") {
    // Development: file dilayani backend, worker mengirim token yang sama ke host ini
    return NextResponse.redirect(new URL(`/api/v1/internal/transcriptions/${job}/file`, request.url), 302);
  }
  try {
    const validUntil = Date.now() + TTL_MS;
    const token = await issueSignedToken({ pathname: loc.storage_key, operations: ["get"], validUntil });
    const { presignedUrl } = await presignUrl(token, {
      operation: "get",
      pathname: loc.storage_key,
      access: "private",
      validUntil,
    });
    const out = NextResponse.redirect(presignedUrl, 302);
    out.headers.set("Cache-Control", "private, no-store");
    return out;
  } catch {
    return fail(502, "media_unavailable", "Gagal membuat URL unduhan");
  }
}
