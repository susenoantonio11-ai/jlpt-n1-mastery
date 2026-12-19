import { z } from "zod";
import { localizedMap } from "@/lib/i18n/runtime";
import { answerOriginSchema } from "./question-schemas";
import { categorySchema } from "./schemas";

export const JOB_STATUSES = [
  "queued",
  "extracting",
  "detecting",
  "structuring",
  "enriching",
  "awaiting_review",
  "completed",
  "failed",
  "cancelled",
] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;
export const ACTIVE_STATUSES: JobStatus[] = ["queued", "extracting", "detecting", "structuring", "enriching"];

export const JOB_STATUS_LABEL: Record<JobStatus, string> = localizedMap("imx.status", JOB_STATUSES);

export const importConfigSchema = z.object({
  upload_mode: z.enum(["direct", "blob", "s3", "unavailable"]),
  max_upload_mb: z.number(),
  max_pages: z.number(),
  accepted_extensions: z.array(z.string()),
  ai_provider: z.string(),
  ai_model: z.string().nullable(),
  ai_configured: z.boolean(),
  ai_data_notice: z.string().nullable(),
  local_ocr_available: z.boolean().default(false),
  local_ocr_engine: z.string().nullable().default(null),
  local_ocr_message: z.string().nullable().default(null),
});
export type ImportConfig = z.infer<typeof importConfigSchema>;

export const jobBriefSchema = z.object({
  id: z.string(),
  status: jobStatusSchema,
  progress_pct: z.number(),
  engine: z.string(),
  total_units: z.number(),
  done_units: z.number(),
  candidates: z.number(),
  approved: z.number(),
  rejected: z.number(),
  pending: z.number(),
  error_message: z.string().nullable(),
  created_at: z.string(),
  finished_at: z.string().nullable(),
});
export type JobBrief = z.infer<typeof jobBriefSchema>;

export const documentSchema = z.object({
  id: z.string(),
  original_filename: z.string(),
  mime_type: z.string(),
  size_bytes: z.number(),
  page_count: z.number().nullable(),
  status: z.string(),
  created_at: z.string(),
  duplicate: z.boolean(),
  latest_job: jobBriefSchema.nullable(),
  questions_saved: z.number(),
  folder_id: z.string().nullable().optional(),
  folder_name: z.string().nullable().optional(),
  vocabulary_added: z.number().optional().default(0),
  kanji_added: z.number().optional().default(0),
});
export type ImportDocument = z.infer<typeof documentSchema>;

export const importSummarySchema = z.object({
  total_documents: z.number(),
  documents_week: z.number(),
  questions_extracted: z.number(),
  questions_week: z.number(),
  vocabulary_added: z.number(),
  vocabulary_week: z.number(),
  kanji_added: z.number(),
  kanji_week: z.number(),
});
export type ImportSummary = z.infer<typeof importSummarySchema>;

// ------------------------------------------------------------------ screening JLPT (pass 2)
export const SCREEN_GROUPS = ["moji_goi", "grammar", "reading", "listening"] as const;
export type ScreenGroup = (typeof SCREEN_GROUPS)[number];

export const pageManifestSchema = z.object({
  page_count: z.number(),
  pages: z.array(
    z.object({
      page: z.number(),
      status: z.string(),
      method: z.string().nullable().optional(),
      ocr_confidence: z.number().nullable().optional(),
      error: z.string().nullable().optional(),
      questions: z.number().nullable().optional(),
      underline: z.number().nullable().optional(),
      acknowledged: z.boolean().optional(),
      route: z.string().nullable().optional(),
      engine: z.string().nullable().optional(),
      conflicts: z.number().optional(),
      unresolved_conflicts: z.number().optional(),
      ocr_warnings: z.array(z.string()).optional(),
    }),
  ),
  counts: z.record(z.string(), z.number()),
  blocking_pages: z.array(z.number()),
  low_confidence_pages: z.array(z.number()),
  complete: z.boolean(),
});
export type PageManifest = z.infer<typeof pageManifestSchema>;

export const screeningSummarySchema = z.object({
  version: z.string().optional(),
  level: z.number().nullable().optional(),
  sections: z.array(
    z.object({
      code: z.string(),
      label_ja: z.string(),
      label_en: z.string(),
      start_page: z.number().nullable(),
      end_page: z.number().nullable(),
      heading_text: z.string().nullable().optional(),
    }),
  ),
  passages: z.array(
    z.object({ id: z.string(), page: z.number().nullable(), role: z.string(), question_ids: z.array(z.string()) }).passthrough(),
  ),
  group_counts: z.record(z.string(), z.number()),
  flag_counts: z.record(z.string(), z.number()),
});

export const screeningFlagSchema = z.object({ code: z.string(), severity: z.string(), message: z.string() });
export const candidateScreeningSchema = z
  .object({
    group: z.string().nullable(),
    evidence: z.array(z.string()),
    flags: z.array(screeningFlagSchema),
    passage_id: z.string().nullable().optional(),
    requires_audio: z.boolean().optional(),
    audio_track_refs: z.array(z.string()).optional(),
    confidence: z.number().optional(),
    resolved: z.array(z.string()).optional(),
  })
  .passthrough();
export type CandidateScreening = z.infer<typeof candidateScreeningSchema>;

export const passageSchema = z
  .object({
    id: z.string(),
    page: z.number().nullable(),
    text: z.string(),
    role: z.string().nullable().optional(),
    question_ids: z.array(z.string()).optional(),
    // bacaan bersama tersimpan (tabel reading_passages); kosong untuk job lama
    record_id: z.string().optional(),
    passage_order: z.number().nullable().optional(),
    page_start: z.number().nullable().optional(),
    page_end: z.number().nullable().optional(),
    jlpt_level: z.number().nullable().optional(),
    review_status: z.enum(["needs_review", "reviewed"]).optional(),
    review_flags: z.array(z.string()).optional(),
    text_edited: z.boolean().optional(),
    origin: z.string().optional(),
    ocr_confidence: z.number().nullable().optional(),
    source_refs: z.array(z.record(z.string(), z.unknown())).optional(),
    question_count: z.number().optional(),
    question_order: z.number().nullable().optional(),
  })
  .passthrough();
export type SharedPassage = z.infer<typeof passageSchema>;

export const audioSegmentSchema = z.object({
  id: z.string(),
  seq: z.number(),
  start_ms: z.number(),
  end_ms: z.number(),
  text: z.string(),
  confidence: z.number().nullable(),
  edited: z.boolean(),
});
export const packageAudioSchema = z.object({
  asset_id: z.string(),
  title: z.string(),
  filename: z.string().nullable().optional(),
  mime_type: z.string(),
  duration_seconds: z.number().nullable(),
  role: z.string(),
  url: z.string(),
  transcript_id: z.string().nullable(),
  transcription_status: z.string().nullable(),
  engine: z.string().nullable().optional(),
  track_numbers: z.array(z.string()),
  segments: z.array(audioSegmentSchema),
});
export type PackageAudio = z.infer<typeof packageAudioSchema>;
export const packageAudioListSchema = z.object({ items: z.array(packageAudioSchema) });

export const jobSchema = jobBriefSchema.extend({
  document_id: z.string(),
  document_filename: z.string(),
  units: z.array(
    z.object({
      index: z.number(),
      kind: z.string(),
      pages: z.array(z.number()),
      status: z.string(),
      error: z.string().nullable(),
      questions: z.number().nullable(),
      method: z.string().nullable(),
      ocr_confidence: z.number().nullable().optional(),
      underline: z.record(z.string(), z.unknown()).nullable().optional(),
    }),
  ),
  warnings: z.array(z.string()),
  answer_key_found: z.number(),
  llm_provider: z.string().nullable(),
  llm_model: z.string().nullable(),
  retry_after_seconds: z.number().nullable(),
  last_error_code: z.string().nullable(),
  page_manifest: pageManifestSchema.nullable().optional(),
  screening: screeningSummarySchema.nullable().optional(),
});
export type ImportJob = z.infer<typeof jobSchema>;

export const candidateDataSchema = z.object({
  category: categorySchema,
  question_type: z.string().nullable(),
  prompt_ja: z.string().nullable(),
  passage_ja: z.string().nullable(),
  stem_ja: z.string(),
  target_text: z.string().nullable(),
  options: z.array(z.string()),
  correct_position: z.number().nullable(),
  answer_confirmed: z.boolean(),
  explanation: z.string().nullable(),
  difficulty: z.number(),
  figure_description: z.string().nullable().optional(),
  include_figure: z.boolean().optional(),
  audio_asset_id: z.string().nullable().optional(),
  audio_start_ms: z.number().nullable().optional(),
  audio_end_ms: z.number().nullable().optional(),
});
export type CandidateData = z.infer<typeof candidateDataSchema>;

export const candidateSchema = z.object({
  id: z.string(),
  sequence_no: z.number(),
  number: z.string().nullable(),
  section: z.string().nullable(),
  page: z.number().nullable(),
  source_excerpt: z.string(),
  data: candidateDataSchema.nullable(),
  raw: z.record(z.string(), z.unknown()),
  invalid_reason: z.string().nullable(),
  answer_source: z.string(),
  answer_origin: answerOriginSchema,
  answer_evidence: z.string().nullable(),
  confidence: z.number().nullable(),
  uncertain_spans: z.array(z.string()),
  review_status: z.enum(["pending", "approved", "rejected"]),
  question_id: z.string().nullable(),
  edited: z.boolean(),
  duplicate_question_id: z.string().nullable(),
  screening: candidateScreeningSchema.nullable().optional(),
  passage: passageSchema.nullable().optional(),
  passage_record_id: z.string().nullable().optional(),
  question_order: z.number().nullable().optional(),
});
export type Candidate = z.infer<typeof candidateSchema>;

export const candidateListSchema = z.object({ items: z.array(candidateSchema) });
export const approveOutSchema = z.object({
  approved: z.number(),
  question_ids: z.array(z.string()),
  skipped: z.array(z.object({ id: z.string(), reason: z.string() })),
});

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
