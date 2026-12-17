import { z } from "zod";

/** Learning Materials (Learning Center) dari Document Import dan Media Library. Data nyata dari API. */
export const MATERIAL_STATUSES = ["ready", "processing", "needs_review", "not_processed", "failed"] as const;
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number];
export type MaterialView = "quiz" | "reader" | "transcript";

export const materialSchema = z.object({
  id: z.string(),
  title: z.string(),
  source: z.enum(["document", "media"]),
  source_id: z.string(),
  file_type: z.enum(["pdf", "document", "image", "audio", "video"]),
  mime_type: z.string(),
  folder_id: z.string().nullable(),
  folder_path: z.string().nullable(),
  jlpt_level: z.number().nullable(),
  level_source: z.enum(["user", "folder"]).nullable(),
  folder_level: z.number().nullable(),
  category: z.string().nullable(),
  status: z.enum(MATERIAL_STATUSES),
  status_reason: z.string().nullable(),
  views: z.array(z.enum(["quiz", "reader", "transcript"])),
  question_count: z.number(),
  gradable_count: z.number(),
  page_count: z.number().nullable(),
  duration_seconds: z.number().nullable(),
  progress_position: z.number().nullable(),
  progress_total: z.number().nullable(),
  updated_at: z.string(),
  last_opened_at: z.string().nullable(),
  // Content Studio: materi published milik admin tampil baca-saja (owned=false)
  publish_status: z.enum(["draft", "published", "unpublished", "archived"]).default("draft"),
  owned: z.boolean().default(true),
  description: z.string().nullable().optional(),
  source_note: z.string().nullable().optional(),
  package_count: z.number().default(0),
});
export type Material = z.infer<typeof materialSchema>;

export const materialListSchema = z.object({
  items: z.array(materialSchema),
  total: z.number(),
  by_level: z.record(z.string(), z.number()),
  unassigned: z.number(),
  by_category: z.record(z.string(), z.number()),
});
export type MaterialList = z.infer<typeof materialListSchema>;

export const packageFileSchema = z.object({
  link_id: z.string().nullable(),
  source: z.enum(["document", "media"]),
  file_id: z.string(),
  role: z.string(),
  title: z.string(),
  file_type: z.enum(["pdf", "document", "image", "audio", "video"]),
  mime_type: z.string(),
  size_bytes: z.number().nullable().optional(),
  duration_seconds: z.number().nullable().optional(),
  page_count: z.number().nullable().optional(),
});
export type PackageFile = z.infer<typeof packageFileSchema>;

const lineSchema = z.object({ start: z.number(), end: z.number(), text: z.string() });
export const materialDetailSchema = materialSchema.extend({
  notes: z.string().nullable(),
  progress: z.record(z.string(), z.unknown()),
  pages: z.array(z.object({ page: z.number().nullable(), text: z.string() })),
  sections: z.array(
    z.object({ title: z.string(), start: z.number(), end: z.number(), summary: z.string().nullable().optional(), lines: z.array(lineSchema) }),
  ),
  vocabulary: z.array(z.object({ word: z.string(), reading: z.string().nullable().optional(), meaning: z.string().nullable().optional() })),
  media_asset_id: z.string().nullable(),
  document_id: z.string().nullable(),
  active_session_id: z.string().nullable(),
  package: z.array(packageFileSchema).default([]),
});
export type MaterialDetail = z.infer<typeof materialDetailSchema>;

export const materialSessionSchema = z.object({ session_id: z.string(), resumed: z.boolean() });

export const fmtDuration = (s: number) => {
  const v = Math.max(0, Math.round(s));
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = String(v % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
