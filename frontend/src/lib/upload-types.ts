// Harus sama dengan backend/app/services/document_reader.py (MIME_BY_EXT)
export const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

export const MAX_UPLOAD_MB = 25;

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

/** Nama file aman untuk path Blob: hanya ASCII sederhana, nama asli tetap dikirim terpisah ke backend. */
export function safeBlobName(name: string): string {
  const ext = extOf(name);
  const base = name
    .slice(0, name.length - (ext ? ext.length + 1 : 0))
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(-60);
  return `${base || "dokumen"}.${ext}`;
}

// Media Library (audio dan gambar). Harus sama dengan backend/app/services/media_service.py (MEDIA_TYPES)
export const MEDIA_MIME_BY_EXT: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};
export const AUDIO_EXTS = ["mp3", "m4a", "wav", "ogg"];
// Video hanya sebagai sumber transkripsi. Harus sama dengan VIDEO_MAX_MB di backend media_service.py.
// Kuota Vercel Blob Hobby 1 GB, jadi batasnya sengaja kecil (MP3 60 menit hanya ~60 MB).
export const VIDEO_EXTS = ["mp4", "webm", "mov"];
export const VIDEO_MAX_MB = 250;
export const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp"];
export const MEDIA_MAX_MB = 150;
export const IMAGE_MAX_MB = 15;
