import { z } from "zod";
import { upload as blobUpload } from "@vercel/blob/client";
import { uploadToS3 } from "@/lib/s3-upload";
import { api, ApiError } from "./api";
import { extOf, MEDIA_MIME_BY_EXT, safeBlobName } from "./upload-types";

export const mediaKindSchema = z.enum(["audio", "image", "video"]);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const folderSchema = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  jlpt_level: z.number().nullable().optional(),
  asset_count: z.number(),
  folder_count: z.number(),
  document_count: z.number().default(0),
  question_count: z.number().default(0),
  created_at: z.string(),
});
export type MediaFolder = z.infer<typeof folderSchema>;

export const segmentSchema = z.object({
  start: z.number(),
  end: z.number(),
  speaker: z.string().nullable().optional(),
  text_ja: z.string(),
});
export type TranscriptSegment = z.infer<typeof segmentSchema>;

export const transcriptVocabSchema = z.object({
  word: z.string(),
  reading: z.string().nullable().optional(),
  meaning_id: z.string().nullable().optional(),
  note_id: z.string().nullable().optional(),
});
export type TranscriptVocab = z.infer<typeof transcriptVocabSchema>;

const transcriptFields = {
  transcript_segments: z.array(segmentSchema).nullable().optional(),
  transcript_vocab: z.array(transcriptVocabSchema).nullable().optional(),
  transcript_origin: z.string().nullable().optional(),
};

/** Materi Content Studio yang memakai file ini (dependensi sebelum hapus/arsip). */
export const materialUseSchema = z.object({
  material_id: z.string(),
  title: z.string().nullable(),
  publish_status: z.string(),
  role: z.string(),
});
export type MaterialUse = z.infer<typeof materialUseSchema>;

/** File dari materi yang sudah diterbitkan (katalog Media Library untuk semua user, baca-saja). */
export const catalogItemSchema = z.object({
  source: z.enum(["document", "media"]),
  file_id: z.string(),
  title: z.string(),
  file_type: z.string(),
  mime_type: z.string(),
  size_bytes: z.number().nullable(),
  duration_seconds: z.number().nullable(),
  page_count: z.number().nullable(),
  role: z.string(),
  material_id: z.string(),
  material_title: z.string(),
  jlpt_level: z.number().nullable(),
  category: z.string().nullable(),
  published_at: z.string().nullable(),
});
export type CatalogItem = z.infer<typeof catalogItemSchema>;

export const assetSchema = z.object({
  id: z.string(),
  folder_id: z.string().nullable(),
  kind: mediaKindSchema,
  title: z.string(),
  filename: z.string(),
  mime_type: z.string(),
  size_bytes: z.number(),
  duration_seconds: z.number().nullable(),
  transcript_ja: z.string().nullable(),
  ...transcriptFields,
  transcript_model: z.string().nullable().optional(),
  note: z.string().nullable(),
  created_at: z.string(),
  question_count: z.number(),
  used_in: z.array(materialUseSchema).default([]),
});
export type MediaAsset = z.infer<typeof assetSchema>;

export const browseSchema = z.object({
  folder: folderSchema.nullable(),
  path: z.array(z.object({ id: z.string(), name: z.string() })),
  folders: z.array(folderSchema),
  assets: z.array(assetSchema),
  documents: z
    .array(
      z.object({
        id: z.string(),
        filename: z.string(),
        mime_type: z.string(),
        status: z.string(),
        page_count: z.number().nullable(),
        question_count: z.number(),
        created_at: z.string(),
      }),
    )
    .default([]),
  question_count: z.number().default(0),
});
export type Browse = z.infer<typeof browseSchema>;

export const mediaRefSchema = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  mime_type: z.string(),
  duration_seconds: z.number().nullable(),
  transcript_ja: z.string().nullable(),
  ...transcriptFields,
});
export type MediaRef = z.infer<typeof mediaRefSchema>;

export const mediaUrl = (id: string) => `/api/media?id=${id}`;

export function fmtDuration(s: number | null | undefined): string {
  if (s == null) return "";
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

export function fmtSize(b: number): string {
  return b >= 1024 * 1024
    ? `${(b / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1024))} KB`;
}

/** Durasi audio dibaca di browser dari metadata file, agar backend tidak perlu mendekode audio. */
export function audioDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const isVideo =
      file.type.startsWith("video/") ||
      ["mp4", "webm", "mov"].includes(extOf(file.name));
    if (
      !isVideo &&
      !file.type.startsWith("audio/") &&
      !["mp3", "m4a", "wav", "ogg"].includes(extOf(file.name))
    )
      return resolve(null);
    const url = URL.createObjectURL(file);
    const el = isVideo ? document.createElement("video") : new Audio();
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    el.preload = "metadata";
    el.onloadedmetadata = () =>
      done(
        Number.isFinite(el.duration) ? Math.round(el.duration * 10) / 10 : null,
      );
    el.onerror = () => done(null);
    setTimeout(() => done(null), 5000);
    el.src = url;
  });
}

type UploadOpts = {
  folderId?: string | null;
  title?: string;
  mode: "s3" | "blob" | "direct";
  userId?: string;
  onPct?: (n: number) => void;
};

export async function uploadMedia(
  file: File,
  opts: UploadOpts,
): Promise<MediaAsset> {
  const duration = await audioDuration(file);
  if (opts.mode === "s3") {
    const key = await uploadToS3(file, "media", opts.onPct);
    return api("/media/assets/blob", assetSchema, {
      method: "POST",
      body: {
        pathname: key,
        filename: file.name,
        title: opts.title || null,
        folder_id: opts.folderId ?? null,
        duration_seconds: duration,
      },
    });
  }
  if (opts.mode === "blob") {
    if (!opts.userId) throw new Error("Sesi tidak valid");
    const ext = extOf(file.name);
    const blob = await blobUpload(
      `media/${opts.userId}/${safeBlobName(file.name)}`,
      file,
      {
        access: "private",
        handleUploadUrl: "/api/uploads/blob",
        contentType: MEDIA_MIME_BY_EXT[ext],
        multipart: file.size > 8 * 1024 * 1024,
        onUploadProgress: (p) => opts.onPct?.(Math.round(p.percentage)),
      },
    );
    return api("/media/assets/blob", assetSchema, {
      method: "POST",
      body: {
        pathname: blob.pathname,
        filename: file.name,
        title: opts.title || null,
        folder_id: opts.folderId ?? null,
        duration_seconds: duration,
      },
    });
  }
  const send = () => {
    const fd = new FormData();
    fd.append("file", file);
    if (opts.title) fd.append("title", opts.title);
    if (opts.folderId) fd.append("folder_id", opts.folderId);
    if (duration != null) fd.append("duration_seconds", String(duration));
    return fetch("/api/v1/media/assets/upload", {
      method: "POST",
      body: fd,
      credentials: "same-origin",
    });
  };
  let res = await send();
  if (res.status === 401) {
    await api("/users/me", z.object({ id: z.string() }));
    res = await send();
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // Tampilkan field yang ditolak validasi (mis. "file: Field required") agar penyebab gagal terlihat
    const fields: { field: string; message: string }[] = body?.error?.fields ?? [];
    const detail = fields.map((f) => `${f.field}: ${f.message}`).join("; ");
    const message = body?.error?.message ?? "Upload gagal";
    throw new ApiError(res.status, body?.error?.code ?? "error", detail ? `${message} (${detail})` : message, fields);
  }
  return assetSchema.parse(body);
}

/** Transkripsi audio dengan AI (memakai kuota provider AI). */
export function transcribeAudio(id: string, overwrite = false) {
  return api(
    `/media/assets/${id}/transcribe${overwrite ? "?overwrite=true" : ""}`,
    assetSchema,
    { method: "POST" },
  );
}

/** Daftar semua folder (untuk pilihan folder di import dan Question Bank). */
export const folderOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string().optional(),
  question_count: z.number().default(0),
});
export type FolderOption = z.infer<typeof folderOptionSchema>;

/** Media Library: kartu materi published per JLPT N5-N1. Hanya ringkasan, tanpa isi soal. */
export const librarySectionSchema = z.object({
  code: z.string(),
  order: z.number(),
  label_ja: z.string(),
  label_en: z.string(),
  count: z.number(),
});
export const libraryCardSchema = z.object({
  material_id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  jlpt_level: z.number(),
  source_note: z.string().nullable(),
  language: z.string().nullable(),
  folder_path: z.string().nullable(),
  asset_types: z.array(z.string()),
  file_count: z.number(),
  question_total: z.number(),
  category_counts: z.record(z.string(), z.number()),
  sections: z.array(librarySectionSchema),
  views: z.array(z.string()),
  published_at: z.string().nullable(),
});
export type LibraryCard = z.infer<typeof libraryCardSchema>;
export const libraryOutSchema = z.object({
  mapping_version: z.string(),
  levels: z.array(z.object({ level: z.number(), count: z.number() })),
  items: z.array(libraryCardSchema),
});
export type LibraryOut = z.infer<typeof libraryOutSchema>;
