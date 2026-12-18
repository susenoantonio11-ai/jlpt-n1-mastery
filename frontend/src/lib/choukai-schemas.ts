import { z } from "zod";

/** Materi Choukai: satu audio utuh, soal = klip virtual [audio_start, audio_end) di file yang sama. */

export const templateSchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  jlpt_level: z.number().nullable(),
  source_year: z.number().nullable(),
  sections: z.array(z.object({ mondai: z.number(), question_count: z.number() })),
  total_questions: z.number(),
  is_system: z.boolean(),
});
export type ChoukaiTemplate = z.infer<typeof templateSchema>;

export const examStatusSchema = z.enum(["processing", "failed", "needs_review", "ready", "published"]);
export type ChoukaiStatus = z.infer<typeof examStatusSchema>;

export const choiceSchema = z.object({ position: z.number(), text: z.string() });
export type Choice = z.infer<typeof choiceSchema>;
export const keyStatusSchema = z.enum(["verified_pdf", "manually_verified", "missing", "uncertain"]);
export type KeyStatus = z.infer<typeof keyStatusSchema>;
export const formTypeSchema = z.enum(["number", "descriptive"]);
export type FormType = z.infer<typeof formTypeSchema>;

export const questionSchema = z.object({
  id: z.string(),
  question_number: z.number(),
  sub_number: z.number().default(0),
  instruction: z.string().nullable().default(null),
  form_type: formTypeSchema.default("number"),
  options: z.array(choiceSchema).default([]),
  key_status: keyStatusSchema.default("missing"),
  source_page: z.number().nullable().default(null),
  key_page: z.number().nullable().default(null),
  extraction_confidence: z.number().nullable().default(null),
  status: z.enum(["detected", "missing", "corrected"]),
  marker_start: z.number().nullable(),
  audio_start: z.number().nullable(),
  audio_end: z.number().nullable(),
  speech_end: z.number().nullable(),
  marker_text: z.string().nullable(),
  marker_confidence: z.number(),
  sequence_confidence: z.number(),
  boundary_confidence: z.number(),
  overall_confidence: z.number(),
  needs_review: z.boolean(),
  question_text: z.string().nullable(),
  option_count: z.number(),
  correct_option: z.number().nullable(),
  answer_source: z.enum(["verified", "ai_suggested", "unavailable"]),
  explanation: z.string().nullable(),
  corrected_at: z.string().nullable(),
});
export type ChoukaiQuestion = z.infer<typeof questionSchema>;

export const sectionSchema = z.object({
  id: z.string(),
  mondai_number: z.number(),
  question_count: z.number(),
  status: z.enum(["detected", "missing"]),
  start_time: z.number().nullable(),
  end_time: z.number().nullable(),
  example_start: z.number().nullable(),
  marker_confidence: z.number(),
  questions: z.array(questionSchema),
});
export type ChoukaiSection = z.infer<typeof sectionSchema>;

export const examSummarySchema = z.object({
  id: z.string(),
  media_id: z.string(),
  template_id: z.string(),
  title: z.string(),
  jlpt_level: z.number().nullable(),
  status: examStatusSchema,
  total_duration: z.number().nullable(),
  total_questions: z.number(),
  detected_questions: z.number(),
  review_count: z.number(),
  question_bank_folder_id: z.string().nullable().default(null),
  auto_publish: z.boolean().default(true),
  material_id: z.string().nullable().default(null),
  learner_published: z.boolean().default(false),
  processing_stage: z.string().nullable().default(null),
  processing_progress: z.number().nullable().default(null),
  processing_message: z.string().nullable().default(null),
  question_bank_count: z.number().default(0),
  question_bank_keyed: z.number().default(0),
  exam_attempts: z.number().default(0),
  last_exam_accuracy: z.number().nullable().default(null),
  best_exam_accuracy: z.number().nullable().default(null),
  exam_in_progress: z.boolean().default(false),
  learning_in_progress: z.boolean().default(false),
  detected_at: z.string().nullable(),
  published_at: z.string().nullable(),
  created_at: z.string(),
});
export type ChoukaiExamSummary = z.infer<typeof examSummarySchema>;

export const anomalySchema = z.object({
  code: z.string(),
  message: z.string(),
  time: z.number().nullable(),
  mondai: z.number().nullable(),
  question: z.number().nullable(),
});

export const examSchema = examSummarySchema.extend({
  transcript_id: z.string().nullable(),
  anomalies: z.array(anomalySchema),
  sections: z.array(sectionSchema),
});
export type ChoukaiExam = z.infer<typeof examSchema>;

const sectionBrief = z.object({ mondai_number: z.number(), question_count: z.number() });

export const learningQuestionSchema = z.object({
  id: z.string(),
  mondai_number: z.number(),
  question_number: z.number(),
  sub_number: z.number().default(0),
  instruction: z.string().nullable().default(null),
  form_type: formTypeSchema.default("number"),
  options: z.array(choiceSchema).default([]),
  key_status: keyStatusSchema.default("missing"),
  audio_start: z.number().nullable(),
  audio_end: z.number().nullable(),
  speech_end: z.number().nullable(),
  question_text: z.string().nullable(),
  option_count: z.number(),
  correct_option: z.number().nullable(),
  answer_source: z.string(),
  explanation: z.string().nullable(),
  topics: z.array(z.string()),
  segments: z.array(z.object({ start_time: z.number(), end_time: z.number(), text: z.string() })),
});
export type LearningQuestion = z.infer<typeof learningQuestionSchema>;

export const learningViewSchema = z.object({
  exam_id: z.string(),
  media_id: z.string(),
  title: z.string(),
  status: z.string(),
  sections: z.array(sectionBrief),
  questions: z.array(learningQuestionSchema),
});
export type LearningView = z.infer<typeof learningViewSchema>;

export const examClipSchema = z.object({
  id: z.string(),
  mondai_number: z.number(),
  question_number: z.number(),
  sub_number: z.number().default(0),
  audio_start: z.number(),
  audio_end: z.number(),
  option_count: z.number(),
  form_type: formTypeSchema.default("number"),
  instruction: z.string().nullable().default(null),
  question_text: z.string().nullable().default(null),
  options: z.array(choiceSchema).default([]),
});
export type ExamClip = z.infer<typeof examClipSchema>;

export const examViewSchema = z.object({
  exam_id: z.string(),
  media_id: z.string(),
  title: z.string(),
  total_duration: z.number().nullable(),
  time_limit_seconds: z.number(),
  sections: z.array(sectionBrief),
  questions: z.array(examClipSchema),
});
export type ExamView = z.infer<typeof examViewSchema>;

export const scoreSchema = z.object({
  total: z.number(),
  answered: z.number(),
  correct: z.number(),
  with_key: z.number(),
  accuracy: z.number().nullable(),
  sections: z.array(
    z.object({
      mondai_number: z.number(),
      total: z.number(),
      correct: z.number(),
      answered: z.number(),
      with_key: z.number(),
    }),
  ),
  questions: z.array(
    z.object({
      id: z.string(),
      mondai_number: z.number(),
      question_number: z.number(),
      sub_number: z.number().default(0),
      options: z.array(choiceSchema).default([]),
      selected: z.number().nullable(),
      correct_option: z.number().nullable(),
      answer_source: z.string(),
      result: z.enum(["correct", "wrong", "unanswered", "no_key"]),
      explanation: z.string().nullable(),
    }),
  ),
});
export type ChoukaiScore = z.infer<typeof scoreSchema>;

/** Sesi Exam/Learning Mode yang tersimpan di database (jawaban, tanda, posisi, hasil). */
export const attemptSummarySchema = z.object({
  id: z.string(),
  exam_id: z.string(),
  mode: z.enum(["exam", "learning"]),
  status: z.enum(["in_progress", "submitted"]),
  started_at: z.string(),
  deadline_at: z.string().nullable(),
  submitted_at: z.string().nullable(),
  current_question_id: z.string().nullable(),
  total_questions: z.number(),
  answered: z.number(),
  correct: z.number().nullable(),
  with_key: z.number().nullable(),
  accuracy: z.number().nullable(),
});
export type AttemptSummary = z.infer<typeof attemptSummarySchema>;
export const attemptSchema = attemptSummarySchema.extend({
  responses: z.array(
    z.object({ question_id: z.string(), selected_option: z.number().nullable(), is_marked: z.boolean() }),
  ),
  result: scoreSchema.nullable(),
  server_now: z.string().nullable(),
});
export type Attempt = z.infer<typeof attemptSchema>;

/** Label pilihan seperti lembar jawaban JLPT (1–4). Nilai tersimpan tetap posisi 1..n. */
export const OPTION_LABELS = ["1", "2", "3", "4", "5", "6"];
const KANJI_NUM = ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

/** 1 -> 一, 14 -> 十四 (untuk judul 問題一 dan 一番). */
export function kanjiNumber(n: number): string {
  if (n <= 10) return KANJI_NUM[n] ?? String(n);
  if (n < 20) return `十${KANJI_NUM[n - 10]}`;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${KANJI_NUM[tens]}十${ones ? KANJI_NUM[ones] : ""}`;
}

/** 75.4 -> "1:15", 3725 -> "1:02:05". */
export function clock(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "–";
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** 75.43 -> "1:15.4" (untuk input koreksi: tidak membulatkan batas klip ke detik penuh). */
export function clockPrecise(seconds: number): string {
  const t = Math.round(seconds * 10) / 10;
  const m = Math.floor(t / 60);
  const sec = (t - m * 60).toFixed(1).padStart(4, "0");
  return `${m}:${sec}`;
}

/** "1:15.5" / "75.5" / "1:02:05" -> detik. NaN bila tidak sah. */
export function parseClock(text: string): number {
  const parts = text.trim().split(":");
  if (!parts.length || parts.length > 3 || parts.some((p) => p === "" || Number.isNaN(Number(p)))) return NaN;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

/** "3番" atau "3番 質問2" (sub-soal dalam satu nomor yang berbagi klip audio). */
export function questionLabel(q: { question_number: number; sub_number?: number }): string {
  return `${q.question_number}番${q.sub_number ? ` 質問${q.sub_number}` : ""}`;
}

/** Teks pilihan ke-n bila ada (pilihan deskriptif dari PDF), selain itu kosong. */
export function choiceText(options: Choice[] | undefined, position: number): string {
  return options?.find((o) => o.position === position)?.text ?? "";
}

/** Deteksi file soal (PDF) Choukai Studio. */
export const pdfExtractionSchema = z.object({
  id: z.string(),
  status: z.enum(["queued", "processing", "completed", "failed"]),
  stage: z.string().nullable(),
  progress: z.number(),
  document_id: z.string().nullable(),
  document_name: z.string().nullable(),
  page_from: z.number(),
  page_to: z.number().nullable(),
  page_count: z.number().nullable(),
  listening_only: z.boolean(),
  engine: z.string().nullable(),
  pages: z.array(
    z.object({
      page: z.number(),
      method: z.string(),
      kind: z.string(),
      chars: z.number(),
      confidence: z.number().nullable(),
    }),
  ),
  key_page: z.number().nullable(),
  mondai: z.array(
    z.object({ mondai: z.number(), option_count: z.number().nullable(), page: z.number().nullable(), listed: z.number() }),
  ),
  items: z.number(),
  keys: z.number(),
  anomalies: z.array(
    z.object({
      code: z.string(),
      message: z.string(),
      mondai: z.number().nullable().optional(),
      question: z.number().nullable().optional(),
    }),
  ),
  reconcile: z
    .object({ filled: z.number(), keyed: z.number(), kept_manual: z.number() })
    .passthrough()
    .nullable(),
  error_message: z.string().nullable(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
});
export type PdfExtraction = z.infer<typeof pdfExtractionSchema>;

// ---------------------------------------------------------------- Listening Studio (learner, baca-saja)

/** Rute: learner = Listening Studio di Learning Center; admin = editor di Content Studio. */
export const CHOUKAI_ADMIN = "/resources/content-studio/choukai";
export const choukaiAdminPath = (id: string, studio = false) => `${CHOUKAI_ADMIN}/${id}${studio ? "/studio" : ""}`;
export const choukaiLearnerPath = (id: string) => `/practice/choukai?material=${id}`;

export const catalogItemSchema = z.object({
  id: z.string(),
  material_id: z.string(),
  question_bank_record_id: z.string().nullable().default(null),
  question_bank_version: z.number().nullable().default(null),
  media_id: z.string(),
  title: z.string(),
  description: z.string().nullable().default(null),
  jlpt_level: z.number().nullable(),
  source_label: z.string().nullable().default(null),
  source_year: z.number().nullable().default(null),
  total_duration: z.number().nullable(),
  mondai_count: z.number(),
  question_count: z.number(),
  keyed_count: z.number().default(0),
  status: z.literal("published"),
  published_at: z.string().nullable().default(null),
  exam_attempts: z.number().default(0),
  last_exam_accuracy: z.number().nullable().default(null),
  best_exam_accuracy: z.number().nullable().default(null),
  exam_in_progress: z.boolean().default(false),
  learning_in_progress: z.boolean().default(false),
});
export type CatalogItem = z.infer<typeof catalogItemSchema>;

export const catalogSchema = z.object({
  items: z.array(catalogItemSchema),
  total: z.number(),
  levels: z.record(z.string(), z.number()),
});

export const workspaceSchema = z.object({
  material: catalogItemSchema,
  instruction: z.string().nullable().default(null),
  mondai: z.array(
    z.object({
      mondai_number: z.number(),
      question_count: z.number(),
      start_time: z.number().nullable().default(null),
      questions: z.array(
        z.object({
          id: z.string(),
          question_number: z.number(),
          sub_number: z.number().default(0),
          audio_start: z.number().nullable().default(null),
          audio_end: z.number().nullable().default(null),
        }),
      ),
    }),
  ),
});
export type ChoukaiWorkspace = z.infer<typeof workspaceSchema>;

/** Ringkasan struktur Choukai pada item Content Studio (admin). */
export const studioChoukaiSchema = z.object({
  exam_id: z.string(),
  media_id: z.string(),
  status: examStatusSchema,
  total_questions: z.number(),
  detected_questions: z.number(),
  review_count: z.number(),
  question_bank_count: z.number().default(0),
  question_bank_keyed: z.number().default(0),
  template_title: z.string().nullable().default(null),
  processing_stage: z.string().nullable().default(null),
  processing_progress: z.number().nullable().default(null),
  processing_message: z.string().nullable().default(null),
});
export type StudioChoukai = z.infer<typeof studioChoukaiSchema>;
