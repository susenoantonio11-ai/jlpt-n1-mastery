import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { MAX_UPLOAD_MB, MEDIA_MAX_MB, MEDIA_MIME_BY_EXT, MIME_BY_EXT, VIDEO_MAX_MB } from "@/lib/upload-types";

// Menerbitkan token upload Vercel Blob untuk browser (client upload), sehingga file besar tidak melewati
// batas body 4,5 MB Vercel Function. Token hanya boleh menulis ke folder uploads/{userId}/ milik user yang
// sedang login, atau ke media/{userId}/ untuk audio dan gambar Media Library. Setelah upload selesai, browser mendaftarkan file ke backend (POST /imports/documents/blob)
// dan backend memeriksa ulang ukuran, tipe (magic bytes), dan pemilik path.
const API_ORIGIN = (process.env.API_ORIGIN ?? "http://localhost:8000").replace(/\/$/, "");

async function currentUserId(request: Request): Promise<string | null> {
  const headers: Record<string, string> = { cookie: request.headers.get("cookie") ?? "" };
  if (process.env.PROXY_SHARED_SECRET) headers["x-proxy-secret"] = process.env.PROXY_SHARED_SECRET;
  const res = await fetch(`${API_ORIGIN}/api/v1/users/me`, { headers, cache: "no-store" });
  if (!res.ok) return null;
  const me = (await res.json()) as { id?: string };
  return typeof me.id === "string" ? me.id : null;
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json({ error: { code: "blob_disabled", message: "Vercel Blob belum dikonfigurasi" } }, { status: 400 });
  }
  const body = (await request.json()) as HandleUploadBody;
  if (body.type !== "blob.generate-client-token") {
    // Callback upload-completed tidak dipakai: pendaftaran file dilakukan browser ke backend.
    return NextResponse.json({ ok: true });
  }
  const userId = await currentUserId(request);
  if (!userId) {
    return NextResponse.json({ error: { code: "unauthorized", message: "Silakan login" } }, { status: 401 });
  }
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (pathname.includes("..")) throw new Error("Path upload tidak valid");
        if (pathname.startsWith(`media/${userId}/`)) {
          return {
            allowedContentTypes: [...new Set(Object.values(MEDIA_MIME_BY_EXT))],
            // batas per jenis diperiksa ulang backend saat registrasi (audio 150 MB, video 250 MB)
            maximumSizeInBytes: Math.max(MEDIA_MAX_MB, VIDEO_MAX_MB) * 1024 * 1024,
            addRandomSuffix: true,
            validUntil: Date.now() + 30 * 60 * 1000,
          };
        }
        if (!pathname.startsWith(`uploads/${userId}/`)) {
          throw new Error("Path upload tidak valid");
        }
        return {
          allowedContentTypes: [...new Set(Object.values(MIME_BY_EXT))],
          maximumSizeInBytes: MAX_UPLOAD_MB * 1024 * 1024,
          addRandomSuffix: true,
          validUntil: Date.now() + 10 * 60 * 1000,
        };
      },
    });
    return NextResponse.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Gagal menyiapkan upload";
    return NextResponse.json({ error: { code: "upload_token_failed", message } }, { status: 400 });
  }
}
