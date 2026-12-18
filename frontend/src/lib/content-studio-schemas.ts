import { z } from "zod";
import { studioChoukaiSchema } from "@/lib/choukai-schemas";
import { packageFileSchema } from "@/lib/learning-material-schemas";

/** Content Studio (admin): data nyata dari /content-studio. Tidak ada data contoh di production. */
export const STAGES = [
  "uploaded",
  "processing",
  "failed",
  "needs_review",
  "ready_to_publish",
  "published",
  "unpublished",
  "archived",
] as const;
export type Stage = (typeof STAGES)[number];

export const CATEGORIES = ["grammar", "vocabulary", "kanji", "reading", "listening"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Lima kategori internal MANABI (urutan baku JLPT: 漢字・言葉・文法・読解・聴解). Bukan section resmi JLPT. */
export const JLPT_CATEGORIES: { id: Category; ja: string }[] = [
  { id: "kanji", ja: "漢字" },
  { id: "vocabulary", ja: "言葉" },
  { id: "grammar", ja: "文法" },
  { id: "reading", ja: "読解" },
  { id: "listening", ja: "聴解" },
];
/** Level JLPT ditampilkan N5 -> N1 (nilai disimpan 5..1). */
export const JLPT_LEVELS = [5, 4, 3, 2, 1] as const;
export const ASSET_ROLES = ["primary_audio", "question_document", "answer_key", "transcript", "reference", "video_source"] as const;
export type AssetRole = (typeof ASSET_ROLES)[number];

export const studioItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable(),
  category_source: z.enum(["admin", "detected"]).nullable(),
  jlpt_level: z.number().nullable(),
  language: z.string().nullable(),
  source_note: z.string().nullable(),
  file_type: z.enum(["pdf", "document", "image", "audio", "video"]),
  is_package: z.boolean(),
  package_count: z.number(),
  publish_status: z.enum(["draft", "published", "unpublished", "archived"]),
  stage: z.enum(STAGES),
  stage_reason: z.string().nullable(),
  question_count: z.number(),
  gradable_count: z.number(),
  views: z.array(z.string()),
  folder_path: z.string().nullable(),
  updated_at: z.string(),
  published_at: z.string().nullable(),
  target_categories: z.array(z.string()).default([]),
  category_mode: z.enum(["auto", "selected"]).default("auto"),
  category_counts: z.record(z.string(), z.number()).default({}),
  out_of_scope_count: z.number().default(0),
  level_source: z.enum(["admin", "folder"]).nullable().optional(),
  question_bank_id: z.string().nullable().optional(),
});
export type StudioItem = z.infer<typeof studioItemSchema>;

export const studioListSchema = z.object({
  items: z.array(studioItemSchema),
  total: z.number(),
  summary: z.object({ total: z.number(), by_stage: z.record(z.string(), z.number()) }),
});
export type StudioList = z.infer<typeof studioListSchema>;

export const studioJobSchema = z.object({
  id: z.string(),
  kind: z.enum(["extraction", "transcription"]),
  file_id: z.string(),
  file_title: z.string(),
  status: z.string(),
  progress: z.number(),
  stage_message: z.string().nullable(),
  error: z.string().nullable(),
  pending_review: z.number(),
  created_at: z.string(),
  finished_at: z.string().nullable(),
  retryable: z.boolean(),
});
export type StudioJob = z.infer<typeof studioJobSchema>;

export const studioDetailSchema = studioItemSchema.extend({
  choukai: studioChoukaiSchema.nullable().default(null),
  files: z.array(packageFileSchema),
  jobs: z.array(studioJobSchema),
  checklist: z.array(z.object({ id: z.string(), ok: z.boolean(), blocking: z.boolean(), message: z.string() })),
  can_publish: z.boolean(),
  published_by_name: z.string().nullable().optional(),
});
export type StudioDetail = z.infer<typeof studioDetailSchema>;

export const processOutSchema = z.object({
  item: studioDetailSchema,
  started: z.array(
    z.object({
      kind: z.enum(["extraction", "transcription"]),
      file_id: z.string(),
      job_id: z.string().nullable().optional(),
      status: z.enum(["started", "running", "skipped", "failed"]),
      message: z.string().nullable().optional(),
    }),
  ),
});
export type ProcessOut = z.infer<typeof processOutSchema>;

export const fileOptionSchema = z.object({
  source: z.enum(["document", "media"]),
  file_id: z.string(),
  title: z.string(),
  file_type: z.string(),
  created_at: z.string(),
});
export type FileOption = z.infer<typeof fileOptionSchema>;

export const STAGE_TONE: Record<Stage, string> = {
  uploaded: "bg-stone-100 text-stone-700 border-stone-200 dark:bg-white/10 dark:text-stone-200 dark:border-white/15",
  processing: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-400/30",
  failed: "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-200 dark:border-red-400/30",
  needs_review: "bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-500/15 dark:text-orange-200 dark:border-orange-400/30",
  ready_to_publish: "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:border-sky-400/30",
  published: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:border-emerald-400/30",
  unpublished: "bg-stone-100 text-stone-600 border-stone-300 dark:bg-white/10 dark:text-stone-300 dark:border-white/15",
  archived: "bg-stone-50 text-stone-500 border-dashed border-stone-300 dark:bg-white/5 dark:text-stone-400 dark:border-white/15",
};
