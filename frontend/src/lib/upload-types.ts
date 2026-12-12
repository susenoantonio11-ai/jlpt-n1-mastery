// Harus sama dengan backend/app/services/document_reader.py (MIME_BY_EXT)
export const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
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
