import { issueSignedToken, presignUrl } from "@vercel/blob";
import { NextResponse } from "next/server";

// Menyajikan audio/gambar Media Library. Backend memeriksa hak akses (pemilik atau soal yang boleh dilihat),
// lalu route ini mengalihkan browser ke URL bertanda tangan berumur pendek: object storage S3 VPS Awan
// (utama), atau Vercel Blob untuk file lama yang belum dipindah. Browser mengambil file
// langsung dari Blob (mendukung Range untuk seek audio) tanpa melewati batas respons 4,5 MB function.
// Route statis /api/media?id=... (bukan /api/media/[id]): rewrite /api/* ke FastAPI di next.config.ts
// diperiksa sebelum route dinamis, sehingga route dinamis di bawah /api tidak pernah tercapai.
const API_ORIGIN = (process.env.API_ORIGIN ?? "http://localhost:8000").replace(/\/$/, "");
const TTL_MS = 60 * 60 * 1000;

type Location = { storage_backend: string; storage_key: string; mime_type: string; filename: string; url?: string | null };

export async function GET(request: Request): Promise<NextResponse> {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: { code: "not_found", message: "Media tidak ditemukan" } }, { status: 404 });
  }
  const headers: Record<string, string> = { cookie: request.headers.get("cookie") ?? "" };
  if (process.env.PROXY_SHARED_SECRET) headers["x-proxy-secret"] = process.env.PROXY_SHARED_SECRET;
  const res = await fetch(`${API_ORIGIN}/api/v1/media/assets/${id}/locate`, { headers, cache: "no-store" });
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
    // Development: file disajikan backend (lewat rewrite /api/v1/*, cookie ikut terkirim)
    return NextResponse.redirect(new URL(`/api/v1/media/assets/${id}/file`, request.url), 302);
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
    return NextResponse.json({ error: { code: "media_unavailable", message: "Gagal membuka file media" } }, { status: 502 });
  }
}
