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
    }),
  ),
  warnings: z.array(z.string()),
  answer_key_found: z.number(),
  llm_provider: z.string().nullable(),
  llm_model: z.string().nullable(),
  retry_after_seconds: z.number().nullable(),
  last_error_code: z.string().nullable(),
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
