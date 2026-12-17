import { z } from "zod";
import { api, ApiError } from "@/lib/api";

// Upload langsung browser -> object storage S3 di VPS Awan. Backend menerbitkan form POST bertanda tangan
// untuk satu key di folder milik user (tipe dan batas ukuran dikunci policy), browser mengirim file ke bucket,
// lalu pemanggil mendaftarkan key ke backend yang memeriksa ulang ukuran, tipe, dan magic bytes.

const presignSchema = z.object({
  url: z.string(),
  fields: z.record(z.string(), z.string()),
  key: z.string(),
  expires_in: z.number(),
  max_bytes: z.number(),
});

export async function uploadToS3(
  file: File,
  scope: "media" | "document",
  onPct?: (n: number) => void,
): Promise<string> {
  const form = await api("/uploads/presign", presignSchema, {
    method: "POST",
    body: { scope, filename: file.name, size_bytes: file.size },
  });
  const fd = new FormData();
  for (const [k, v] of Object.entries(form.fields)) fd.append(k, v);
  fd.append("file", file); // field file wajib paling akhir
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", form.url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onPct?.(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new ApiError(xhr.status, "storage_upload_failed", "Upload ke penyimpanan file gagal"));
    xhr.onerror = () => reject(new ApiError(0, "network_error", "Tidak dapat terhubung ke penyimpanan file"));
    xhr.send(fd);
  });
  onPct?.(100);
  return form.key;
}
