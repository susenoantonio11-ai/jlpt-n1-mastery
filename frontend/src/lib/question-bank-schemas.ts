import { z } from "zod";

/** Question Bank (admin), Media Library analytics, dan Learning Materials per kategori. Data nyata dari API. */
export const DESTINATIONS = ["learning_material", "media_library"] as const;
export type Destination = (typeof DESTINATIONS)[number];
export const TRANSFER_STATUSES = ["not_transferred", "queued", "transferred", "failed", "outdated"] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

/** Empat Learning Category tampilan. 言語知識 = label gabungan; data kanji dan vocabulary tetap terpisah. */
export const LEARNING_GROUPS = [
  { id: "language_knowledge", ja: "言語知識（漢字、語彙）", cats: ["kanji", "vocabulary"] },
  { id: "grammar", ja: "文法", cats: ["grammar"] },
  { id: "reading", ja: "読解", cats: ["reading"] },
  { id: "listening", ja: "聴解", cats: ["listening"] },
] as const;
export type LearningGroup = (typeof LEARNING_GROUPS)[number]["id"];
export const GROUP_JA: Record<string, string> = Object.fromEntries(LEARNING_GROUPS.map((g) => [g.id, g.ja]));

const transferState = z.object({
  status: z.enum(TRANSFER_STATUSES),
  source_version: z.number().nullable(),
  transferred_at: z.string().nullable(),
  last_error: z.string().nullable(),
  attempts: z.number(),
});
export type TransferState = z.infer<typeof transferState>;

export const qbRecordSchema = z.object({
  id: z.string(),
  kind: z.enum(["material", "collection"]).default("material"),
  material_id: z.string().nullable(),
  name: z.string(),
  folder_id: z.string().nullable(),
  folder_path: z.string().nullable(),
  jlpt_level: z.number().nullable(),
  target_categories: z.array(z.string()),
  learning_groups: z.array(z.string()),
  category_counts: z.record(z.string(), z.number()),
  question_count: z.number(),
  gradable_count: z.number(),
  pending_review: z.number(),
  review_state: z.enum(["approved", "in_review", "empty"]),
  file_type: z.string(),
  source_files: z.array(z.string()),
  description: z.string().nullable(),
  source_note: z.string().nullable(),
  publish_status: z.string(),
  version: z.number(),
  saved_at: z.string(),
  updated_at: z.string(),
  transfers: z.record(z.string(), transferState),
  owner_name: z.string().nullable().optional(),
  system_owned: z.boolean().optional(),
});
export type QBRecord = z.infer<typeof qbRecordSchema>;

export const qbFolderSchema = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  name: z.string(),
  path: z.string(),
  record_count: z.number(),
  question_count: z.number(),
});
export type QBFolder = z.infer<typeof qbFolderSchema>;

export const qbListSchema = z.object({
  items: z.array(qbRecordSchema),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
  summary: z.object({
    total_records: z.number(),
    total_questions: z.number(),
    levels: z.record(z.string(), z.number()),
    level_records: z.record(z.string(), z.number()),
    groups: z.record(z.string(), z.number()),
    in_review: z.number(),
    ready_to_transfer: z.number(),
    unassigned_level: z.number(),
    unlinked_questions: z.number().default(0),
  }),
  folders: z.array(qbFolderSchema),
});
export type QBList = z.infer<typeof qbListSchema>;

export const transferPreviewSchema = z.object({
  destination: z.enum(DESTINATIONS),
  items: z.array(
    z.object({
      record_id: z.string(),
      name: z.string(),
      jlpt_level: z.number().nullable(),
      learning_groups: z.array(z.string()),
      question_count: z.number(),
      current_status: z.enum(TRANSFER_STATUSES),
      ok: z.boolean(),
      warnings: z.array(z.string()),
      kind: z.enum(["material", "collection"]).default("material"),
      needs_level: z.boolean().default(false),
      blocking_pages: z
        .array(z.object({ job_id: z.string(), document_id: z.string(), title: z.string(), pages: z.array(z.number()) }))
        .default([]),
    }),
  ),
  total_questions: z.number(),
  ready: z.number(),
  blocked: z.number(),
});
export type TransferPreview = z.infer<typeof transferPreviewSchema>;

export const transferOutSchema = z.object({
  destination: z.enum(DESTINATIONS),
  results: z.array(
    z.object({
      record_id: z.string(),
      name: z.string().nullable(),
      status: z.enum(TRANSFER_STATUSES),
      outcome: z.string(),
      message: z.string().nullable(),
    }),
  ),
  transferred: z.number(),
  failed: z.number(),
});

export const qbHistorySchema = z.object({
  record_id: z.string(),
  name: z.string(),
  version: z.number(),
  entries: z.array(
    z.object({
      kind: z.enum(["revision", "transfer"]),
      action: z.string(),
      version: z.number().nullable(),
      actor_name: z.string().nullable(),
      created_at: z.string(),
      changes: z.record(z.string(), z.unknown()).default({}),
      destination: z.string().nullable(),
      from_status: z.string().nullable(),
      to_status: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
});
export type QBHistory = z.infer<typeof qbHistorySchema>;

export const saveOutSchema = z.object({ record_id: z.string(), created: z.boolean(), version: z.number() });

export const mediaAnalyticsSchema = z.object({
  total_resources: z.number(),
  total_questions: z.number(),
  levels_covered: z.array(z.number()),
  categories_covered: z.number(),
  library_studio_total: z.number(),
  by_level: z.array(z.object({ level: z.number(), resources: z.number(), questions: z.number() })),
  by_group: z.array(z.object({ group: z.string(), resources: z.number(), questions: z.number() })),
  library_studio: z.record(z.string(), z.record(z.string(), z.number())),
  resources: z.array(
    z.object({
      record_id: z.string(),
      title: z.string(),
      jlpt_level: z.number().nullable(),
      kind: z.enum(["material", "collection"]).default("material"),
      learning_groups: z.array(z.string()),
      category_counts: z.record(z.string(), z.number()),
      question_total: z.number(),
      source_note: z.string().nullable(),
      file_types: z.array(z.string()),
      transferred_at: z.string().nullable(),
      status: z.literal("resource").default("resource"),
    }),
  ),
  unleveled_questions: z.number().default(0),
  last_updated: z.string().nullable(),
});
export type MediaAnalytics = z.infer<typeof mediaAnalyticsSchema>;

export const learningCatalogSchema = z.object({
  level: z.number(),
  levels: z.array(z.object({ level: z.number(), materials: z.number(), questions: z.number() })),
  categories: z.record(z.string(), z.number()),
  materials: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      kind: z.enum(["material", "collection"]).default("material"),
      folder_path: z.string().nullable(),
      category_counts: z.record(z.string(), z.number()),
      question_total: z.number(),
      jlpt_level: z.number().nullable().optional(),
      source: z.enum(["document", "media"]).optional(),
      file_type: z.string().nullable().optional(),
      source_note: z.string().nullable().optional(),
      published_at: z.string().nullable().optional(),
    }),
  ),
  category_materials: z.record(z.string(), z.number()).optional(),
  query: z.string().nullable().optional(),
});
export type LearningCatalog = z.infer<typeof learningCatalogSchema>;

export const catalogSessionSchema = z.object({ session_id: z.string(), resumed: z.boolean(), total_questions: z.number() });
/** POST /learning-materials/session/count: soal yang cocok dengan Learning Setup (aturan sama dengan Start Learning). */
export const catalogCountSchema = z.object({ matching: z.number(), materials: z.number() });

/** Kunci idempotensi per klik/konfirmasi transfer. */
export function newIdempotencyKey(): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  return `qb-${r}`.replace(/[^A-Za-z0-9._:-]/g, "");
}

/** Soal di dalam satu record Question Bank (admin). */
export const qbQuestionItemSchema = z.object({
  id: z.string(),
  code: z.string().nullable(),
  category: z.string(),
  question_type: z.string().nullable(),
  preview: z.string(),
  verification_status: z.string(),
  answer_origin: z.string(),
  has_key: z.boolean(),
  source_page: z.number().nullable(),
  source_question_number: z.string().nullable(),
  owner_name: z.string().nullable(),
  system_owned: z.boolean(),
  deleted: z.boolean(),
  updated_at: z.string(),
});
export type QBQuestionItem = z.infer<typeof qbQuestionItemSchema>;
export const qbQuestionListSchema = z.object({
  record_id: z.string(),
  items: z.array(qbQuestionItemSchema),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
  category_counts: z.record(z.string(), z.number()),
});
export type QBQuestionList = z.infer<typeof qbQuestionListSchema>;
export const qbQuestionRecordSchema = z.object({ record_id: z.string().nullable(), kind: z.string().nullable() });

/** GET /question-bank/records/{id}/delete-preview: apa yang terjadi bila record dihapus. */
export const deletePreviewSchema = z.object({
  record_id: z.string(),
  name: z.string(),
  kind: z.enum(["material", "collection"]),
  question_count: z.number(),
  learning_material: z.enum(TRANSFER_STATUSES),
  media_library: z.enum(TRANSFER_STATUSES),
  sessions: z.number(),
  in_progress_sessions: z.number(),
  stale_sessions: z.number().default(0),
  answers: z.number(),
  bookmarks: z.number(),
  files: z.array(z.object({ kind: z.enum(["document", "media"]), id: z.string(), name: z.string(), role: z.string().nullable(), storage_backend: z.string(), shared: z.boolean() })),
  blockers: z.array(z.string()),
  warnings: z.array(z.string()),
  requires_withdraw: z.boolean(),
  can_delete: z.boolean(),
});
export type DeletePreview = z.infer<typeof deletePreviewSchema>;
export const deleteRecordOutSchema = z.object({
  record_id: z.string(),
  name: z.string(),
  questions_hidden: z.number(),
  files_deleted: z.array(z.string()),
  files_failed: z.array(z.string()),
  files_kept: z.array(z.string()),
});
