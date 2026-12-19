import { z } from "zod";

/** Skema API AI Transcription & Topic Segmentation (backend /api/v1/media/transcriptions). */
export const jobStatusSchema = z.enum([
  "queued",
  "extracting",
  "transcribing",
  "segmenting",
  "completed",
  "failed",
  "cancelled",
]);
export type JobStatus = z.infer<typeof jobStatusSchema>;
export const ACTIVE_STATUSES: JobStatus[] = ["queued", "extracting", "transcribing", "segmenting"];

export const jobSchema = z.object({
  id: z.string(),
  media_id: z.string(),
  status: jobStatusSchema,
  progress: z.number(),
  stage_message: z.string().nullable(),
  language: z.string(),
  detected_language: z.string().nullable(),
  model_name: z.string(),
  enable_topics: z.boolean(),
  error_message: z.string().nullable(),
  attempts: z.number(),
  max_attempts: z.number(),
  cancel_requested: z.boolean(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  available_at: z.string(),
  metrics: z.record(z.string(), z.unknown()).default({}),
  transcript_id: z.string().nullable(),
  queue_position: z.number().nullable(),
  worker_last_seen: z.string().nullable(),
  queued_seconds: z.number().nullable().optional(),
});
export type TranscriptionJob = z.infer<typeof jobSchema>;

export const segmentSchema = z.object({
  id: z.string(),
  sequence_number: z.number(),
  start_time: z.number(),
  end_time: z.number(),
  text: z.string(),
  original_text: z.string().nullable(),
  language: z.string().nullable(),
  confidence: z.number().nullable(),
  topic_id: z.string().nullable().optional(),
});
export type Segment = z.infer<typeof segmentSchema>;

export const resultSchema = z.object({
  id: z.string(),
  job_id: z.string(),
  media_id: z.string(),
  language: z.string(),
  full_text: z.string(),
  processing_metadata: z.record(z.string(), z.unknown()),
  created_at: z.string(),
  updated_at: z.string(),
  segments: z.array(segmentSchema),
  verified: z.boolean().optional().default(false),
  verified_at: z.string().nullable().optional(),
  copied_to_media: z.boolean().nullable().optional(),
});
export type TranscriptResult = z.infer<typeof resultSchema>;

export const topicSchema = z.object({
  id: z.string(),
  sequence_number: z.number(),
  title: z.string(),
  summary: z.string(),
  keywords: z.array(z.string()),
  start_time: z.number(),
  end_time: z.number(),
  title_edited: z.boolean(),
  summary_edited: z.boolean(),
  boundary_score: z.number().nullable(),
  segment_ids: z.array(z.string()),
});
export type Topic = z.infer<typeof topicSchema>;
export const topicsSchema = z.object({ transcript_id: z.string(), topics: z.array(topicSchema) });

/** 0:05, 12:30, 1:02:03 */
export function stamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export function exportUrl(jobId: string, format: "txt" | "docx" | "srt" | "vtt"): string {
  return `/api/v1/media/transcriptions/${jobId}/export?format=${format}`;
}
