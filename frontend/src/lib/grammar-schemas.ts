import { z } from "zod";
import { jobStatusSchema } from "./import-schemas";

export const GRAMMAR_CHANGED_EVENT = "grammar:changed";
export const LEVELS = [5, 4, 3, 2, 1] as const;

export const grammarStatusSchema = z.enum(["new", "learning", "familiar", "mastered"]);
export type GrammarStatus = z.infer<typeof grammarStatusSchema>;
export const STATUS_LABEL: Record<GrammarStatus, string> = {
  new: "Baru",
  learning: "Sedang dipelajari",
  familiar: "Sudah familiar",
  mastered: "Dikuasai",
};

export const levelSourceSchema = z.enum(["seed", "library", "document", "ai", "user"]);
export type LevelSource = z.infer<typeof levelSourceSchema>;
export const LEVEL_SOURCE_LABEL: Record<LevelSource, string> = {
  seed: "Perkiraan penyusun aplikasi",
  library: "Mengikuti library",
  document: "Disebut di dokumen",
  ai: "Perkiraan AI",
  user: "Ditetapkan olehmu",
};

export const FIELD_ORIGIN_LABEL: Record<string, string> = {
  source: "Dari dokumen",
  ai_generated: "Dibuat AI, perlu dicek",
  user: "Ditulis/diubah user",
  analyzer: "Analisis morfologi",
  mixed: "Campuran dokumen + AI",
};

/** Warna per level, dipakai konsisten di tab, badge, dan kartu. */
export const LEVEL_TONE: Record<number, { badge: string; tab: string; card: string; dot: string }> = {
  5: { badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200", tab: "data-[active=true]:border-emerald-500", card: "border-l-emerald-500", dot: "bg-emerald-500" },
  4: { badge: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200", tab: "data-[active=true]:border-teal-500", card: "border-l-teal-500", dot: "bg-teal-500" },
  3: { badge: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200", tab: "data-[active=true]:border-sky-500", card: "border-l-sky-500", dot: "bg-sky-500" },
  2: { badge: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200", tab: "data-[active=true]:border-violet-500", card: "border-l-violet-500", dot: "bg-violet-500" },
  1: { badge: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200", tab: "data-[active=true]:border-rose-500", card: "border-l-rose-500", dot: "bg-rose-500" },
};

const stateSchema = z.object({
  status: grammarStatusSchema,
  favorite: z.boolean(),
  note: z.string().nullable(),
  last_studied_at: z.string().nullable(),
});
export type GrammarState = z.infer<typeof stateSchema>;
export { stateSchema as grammarStateSchema };

export const grammarItemSchema = z.object({
  id: z.string(),
  code: z.string(),
  pattern: z.string(),
  reading: z.string(),
  romaji: z.string().nullable(),
  category: z.string().nullable(),
  meaning_id: z.string(),
  meaning_en: z.string().nullable(),
  jlpt_level: z.number(),
  level_source: levelSourceSchema,
  level_confidence: z.number().nullable(),
  level_needs_review: z.boolean(),
  difficulty: z.number().nullable(),
  owned: z.boolean(),
  origin: z.string(),
  verification_status: z.string(),
  source_document_id: z.string().nullable(),
  created_at: z.string(),
  question_count: z.number(),
  state: stateSchema,
});
export type GrammarItem = z.infer<typeof grammarItemSchema>;

const tokenSchema = z.object({ s: z.string(), r: z.string().nullable().optional() });
export const exampleOutSchema = z.object({
  ja: z.string(),
  reading: z.string().nullable(),
  tokens: z.array(tokenSchema),
  id: z.string(),
  en: z.string(),
  origin: z.string(),
  translation_origin: z.string().nullable(),
  personal: z.boolean(),
});
export type GrammarExample = z.infer<typeof exampleOutSchema>;
const similarSchema = z.object({ pattern: z.string(), difference_id: z.string() });

export const grammarDetailSchema = grammarItemSchema.extend({
  explanation_id: z.string().nullable(),
  explanation_en: z.string().nullable(),
  formation: z.string(),
  connections: z.string().nullable(),
  usage_notes: z.string().nullable(),
  nuance: z.string().nullable(),
  formality: z.string().nullable(),
  common_mistakes: z.string().nullable(),
  exam_tips: z.string().nullable(),
  examples: z.array(exampleOutSchema),
  similar: z.array(similarSchema),
  related: z.array(
    z.object({
      id: z.string().nullable(),
      pattern: z.string(),
      reading: z.string().nullable(),
      romaji: z.string().nullable(),
      meaning_id: z.string().nullable(),
      jlpt_level: z.number().nullable(),
      relation_type: z.string(),
      note_id: z.string().nullable(),
    }),
  ),
  sources: z.array(
    z.object({
      document_id: z.string().nullable(),
      filename: z.string(),
      page: z.number().nullable(),
      section: z.string().nullable(),
      excerpt: z.string().nullable(),
      personal: z.boolean(),
    }),
  ),
  field_origin: z.record(z.string(), z.string()),
  editable: z.boolean(),
});
export type GrammarDetail = z.infer<typeof grammarDetailSchema>;

export const levelSummarySchema = z.object({
  level: z.number(),
  total: z.number(),
  mastered: z.number(),
  familiar: z.number(),
  learning: z.number(),
  recent: z.number(),
  needs_review: z.number(),
  favorite: z.number(),
  progress_pct: z.number(),
});
export type LevelSummary = z.infer<typeof levelSummarySchema>;
export const facetsSchema = z.object({
  levels: z.array(levelSummarySchema),
  categories: z.array(z.string()),
  documents: z.array(z.object({ id: z.string(), filename: z.string(), count: z.number() })),
});
export type GrammarFacets = z.infer<typeof facetsSchema>;

// ---------------------------------------------------------------- draft (tambah/edit/review)
export const exampleInSchema = z.object({
  ja: z.string(),
  id: z.string(),
  en: z.string(),
  origin: z.enum(["source", "ai_generated", "user"]),
  translation_origin: z.enum(["source", "ai_generated", "user"]).nullable().optional(),
});
export type ExampleIn = z.infer<typeof exampleInSchema>;
export const draftSchema = z.object({
  pattern: z.string(),
  reading: z.string(),
  romaji: z.string(),
  category: z.string(),
  meaning_id: z.string(),
  meaning_en: z.string(),
  explanation_id: z.string(),
  explanation_en: z.string(),
  formation: z.string(),
  connections: z.string(),
  usage_notes: z.string(),
  nuance: z.string(),
  formality: z.string(),
  common_mistakes: z.string(),
  exam_tips: z.string(),
  similar: z.array(similarSchema),
  examples: z.array(exampleInSchema),
});
export type GrammarDraft = z.infer<typeof draftSchema>;
export const EMPTY_DRAFT: GrammarDraft = {
  pattern: "",
  reading: "",
  romaji: "",
  category: "",
  meaning_id: "",
  meaning_en: "",
  explanation_id: "",
  explanation_en: "",
  formation: "",
  connections: "",
  usage_notes: "",
  nuance: "",
  formality: "",
  common_mistakes: "",
  exam_tips: "",
  similar: [],
  examples: [],
};

export const assistSchema = z.object({
  draft: draftSchema,
  ai_fields: z.array(z.string()),
  predicted_level: z.number().nullable(),
  level_confidence: z.number().nullable(),
  model: z.string(),
  duplicate_of: z.string().nullable(),
});
export type AssistResult = z.infer<typeof assistSchema>;

// ---------------------------------------------------------------- import
export const HISTORY_LABEL: Record<string, string> = {
  uploaded: "Uploaded",
  processing: "Processing",
  review_required: "Review Required",
  completed: "Completed",
  failed: "Failed",
};
export const HISTORY_TONE: Record<string, string> = {
  uploaded: "bg-slate-100 text-slate-700",
  processing: "bg-sky-100 text-sky-800",
  review_required: "bg-amber-100 text-amber-800",
  completed: "bg-emerald-100 text-emerald-800",
  failed: "bg-rose-100 text-rose-800",
};

export const grammarJobSchema = z.object({
  id: z.string(),
  document_id: z.string(),
  document_filename: z.string(),
  status: jobStatusSchema,
  history_status: z.enum(["uploaded", "processing", "review_required", "completed", "failed"]),
  progress_pct: z.number(),
  engine: z.string(),
  total_units: z.number(),
  done_units: z.number(),
  failed_units: z.number(),
  extracted: z.number(),
  approved: z.number(),
  imported: z.number(),
  rejected: z.number(),
  pending: z.number(),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
  llm_provider: z.string().nullable(),
  llm_model: z.string().nullable(),
  created_at: z.string(),
  finished_at: z.string().nullable(),
  retry_after_seconds: z.number().nullable().optional(),
  last_error_code: z.string().nullable().optional(),
  reused: z.boolean(),
  ignored_examples: z.array(z.object({ text: z.string(), kind: z.string() })),
});
export type GrammarJob = z.infer<typeof grammarJobSchema>;

export const ACTION_LABEL: Record<string, string> = {
  create: "Buat baru",
  update: "Update milikku",
  add_examples: "Tambah contoh",
  add_source: "Tambah sumber",
  skip: "Lewati",
};
export const DUP_LABEL: Record<string, string> = {
  new: "Baru",
  duplicate_own: "Sudah ada (milikmu)",
  duplicate_system: "Sudah ada (contoh)",
};

export const candidateSchema = z.object({
  id: z.string(),
  sequence_no: z.number(),
  page: z.number().nullable(),
  pages: z.array(z.number()),
  section: z.string().nullable(),
  source_excerpt: z.string(),
  draft: draftSchema,
  field_origin: z.record(z.string(), z.string()),
  from_document: z.object({
    meaning: z.string(),
    explanation: z.string(),
    formation: z.string(),
    examples: z.array(z.object({ ja: z.string(), translation: z.string() })),
    level_evidence: z.string(),
  }),
  confidence: z.number().nullable(),
  level: z.number().nullable(),
  level_source: levelSourceSchema.nullable(),
  level_confidence: z.number().nullable(),
  level_needs_review: z.boolean(),
  level_note: z.string().nullable(),
  enrich_status: z.string(),
  duplicate_status: z.enum(["new", "duplicate_own", "duplicate_system"]),
  duplicate_id: z.string().nullable(),
  duplicate_pattern: z.string().nullable(),
  suggested_action: z.enum(["create", "update", "add_examples", "add_source", "skip"]),
  review_status: z.enum(["pending", "approved", "rejected"]),
  action: z.string().nullable(),
  grammar_id: z.string().nullable(),
  edited: z.boolean(),
});
export type GrammarCandidate = z.infer<typeof candidateSchema>;

export const approveOutSchema = z.object({
  created: z.number(),
  updated: z.number(),
  examples_added: z.number(),
  sources_added: z.number(),
  skipped: z.array(z.object({ id: z.string(), reason: z.string() })),
  grammar_ids: z.array(z.string()),
});

export function levelLabel(n: number | null | undefined) {
  return n ? `N${n}` : "?";
}

export function emitGrammarChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(GRAMMAR_CHANGED_EVENT));
}
