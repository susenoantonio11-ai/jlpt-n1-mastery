import { upload as blobUpload } from "@vercel/blob/client";
import { z } from "zod";
import { api, ApiError } from "@/lib/api";
import { documentSchema, type ImportDocument } from "@/lib/import-schemas";
import { extOf, MIME_BY_EXT, safeBlobName } from "@/lib/upload-types";
import { uploadToS3 } from "@/lib/s3-upload";

export const meSchema = z.object({ id: z.string() });

/** Upload langsung ke API (mode storage lokal). */
export async function uploadDirect(file: File, folderId: string): Promise<ImportDocument> {
  const send = () => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("filename", file.name);
    if (folderId) fd.append("folder_id", folderId);
    return fetch("/api/v1/imports/documents", { method: "POST", body: fd, credentials: "same-origin" });
  };
  let res = await send();
  if (res.status === 401) {
    await api("/users/me", meSchema); // memicu refresh token bila access token kedaluwarsa
    res = await send();
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? "Upload gagal");
  return documentSchema.parse(body);
}

/** Upload ke Vercel Blob (client upload, melewati batas 4,5 MB function), lalu daftarkan ke API. */
export async function uploadViaBlob(file: File, userId: string, folderId: string, onPct: (n: number) => void): Promise<ImportDocument> {
  const ext = extOf(file.name);
  const blob = await blobUpload(`uploads/${userId}/${safeBlobName(file.name)}`, file, {
    access: "private",
    handleUploadUrl: "/api/uploads/blob",
    contentType: MIME_BY_EXT[ext],
    multipart: file.size > 8 * 1024 * 1024,
    onUploadProgress: (p) => onPct(Math.round(p.percentage)),
  });
  return api("/imports/documents/blob", documentSchema, {
    method: "POST",
    body: { pathname: blob.pathname, filename: file.name, folder_id: folderId || null },
  });
}

/** Upload langsung ke object storage S3 VPS Awan (form bertanda tangan), lalu daftarkan ke API. */
export async function uploadViaS3(file: File, folderId: string, onPct: (n: number) => void): Promise<ImportDocument> {
  const key = await uploadToS3(file, "document", onPct);
  return api("/imports/documents/blob", documentSchema, {
    method: "POST",
    body: { pathname: key, filename: file.name, folder_id: folderId || null },
  });
}

/** Pilih jalur upload dokumen sesuai mode server (s3, blob, atau direct). */
export async function uploadDocument(
  file: File,
  mode: "s3" | "blob" | "direct" | "unavailable",
  userId: string | null,
  folderId: string,
  onPct: (n: number) => void,
): Promise<ImportDocument> {
  if (mode === "s3") return uploadViaS3(file, folderId, onPct);
  if (mode === "blob" && userId) return uploadViaBlob(file, userId, folderId, onPct);
  return uploadDirect(file, folderId);
}
