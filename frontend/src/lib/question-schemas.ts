import { z } from "zod";
import { categorySchema } from "./schemas";

export const ANSWER_ORIGINS = ["source_document", "user_verified", "ai_suggested", "unknown"] as const;
export const VERIFICATION = ["unverified", "needs_review", "verified", "rejected"] as const;
export const answerOriginSchema = z.enum(ANSWER_ORIGINS);
export const verificationSchema = z.enum(VERIFICATION);
export type AnswerOrigin = z.infer<typeof answerOriginSchema>;
export type Verification = z.infer<typeof verificationSchema>;

export const grammarBriefSchema = z.object({
  id: z.string(),
  code: z.string(),
  pattern: z.string(),
  reading: z.string(),
  meaning_id: z.string(),
  jlpt_level: z.number(),
});
export type GrammarBrief = z.infer<typeof grammarBriefSchema>;

const docBrief = z.object({ id: z.string(), filename: z.string() });
const folderBrief = z.object({ id: z.string(), name: z.string(), question_count: z.number().default(0) });

export const questionListItemSchema = z.object({
  id: z.string(),
  code: z.string(),
  category: categorySchema,
  question_type: z.string().nullable(),
  stem_ja: z.string(),
  target_text: z.string().nullable(),
  difficulty: z.number(),
  answer_origin: answerOriginSchema,
  verification_status: verificationSchema,
  source_type: z.string(),
  source_document: docBrief.nullable(),
  is_own: z.boolean(),
  is_bookmarked: z.boolean(),
  has_note: z.boolean(),
  grammar: z.array(grammarBriefSchema),
  tags: z.array(z.string()),
  attempts: z.number(),
  correct: z.number(),
  created_at: z.string(),
  has_audio: z.boolean().optional(),
  folder: folderBrief.nullable().optional(),
  needs_classification: z.boolean().default(false),
});
export type QuestionListItem = z.infer<typeof questionListItemSchema>;

export const questionListSchema = z.object({
  items: z.array(questionListItemSchema),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
});

export const explanationSchema = z.object({
  id: z.string(),
  kind: z.string(),
  language: z.string(),
  content: z.record(z.string(), z.unknown()),
  origin: z.enum(["source", "ai_generated", "user", "analyzer"]),
  verification_status: verificationSchema,
  llm_model: z.string().nullable(),
  updated_at: z.string(),
});
export type Explanation = z.infer<typeof explanationSchema>;

export const noteSchema = z.object({ id: z.string(), body: z.string(), created_at: z.string(), updated_at: z.string() });
export type Note = z.infer<typeof noteSchema>;

const mediaRef = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  mime_type: z.string(),
  duration_seconds: z.number().nullable(),
  transcript_ja: z.string().nullable(),
  transcript_segments: z
    .array(z.object({ start: z.number(), end: z.number(), speaker: z.string().nullable().optional(), text_ja: z.string() }))
    .nullable()
    .optional(),
  transcript_vocab: z
    .array(
      z.object({
        word: z.string(),
        reading: z.string().nullable().optional(),
        meaning_id: z.string().nullable().optional(),
        note_id: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  transcript_origin: z.string().nullable().optional(),
});

export const questionDetailSchema = questionListItemSchema.extend({
  audio: mediaRef.nullable().optional(),
  image: mediaRef.nullable().optional(),
  prompt_ja: z.string().nullable(),
  passage_ja: z.string().nullable(),
  // Bacaan bersama 読解: passage_ja di atas berisi teks bacaan itu (satu sumber untuk semua soalnya)
  shared_passage: z
    .object({
      id: z.string(),
      key: z.string().nullable(),
      question_count: z.number(),
      question_order: z.number().nullable(),
      review_status: z.string(),
    })
    .passthrough()
    .nullable()
    .optional(),
  source_page: z.number().nullable(),
  options: z.array(z.object({ id: z.string(), position: z.number(), text_ja: z.string(), is_correct: z.boolean() })),
  reading: z.string().nullable(),
  translation_id: z.string().nullable(),
  explanation: z.string().nullable(),
  explanations: z.array(explanationSchema),
  notes: z.array(noteSchema),
  updated_at: z.string(),
});
export type QuestionDetail = z.infer<typeof questionDetailSchema>;

export const historySchema = z.object({
  revisions: z.array(
    z.object({
      revision_no: z.number(),
      change_note: z.string().nullable(),
      created_at: z.string(),
      snapshot: z.record(z.string(), z.unknown()),
    }),
  ),
  attempts: z.array(
    z.object({
      answered_at: z.string(),
      is_correct: z.boolean(),
      selected_position: z.number().nullable(),
      time_spent_ms: z.number().nullable(),
      mode: z.string(),
    }),
  ),
});
export type QuestionHistory = z.infer<typeof historySchema>;

export const facetsSchema = z.object({
  documents: z.array(docBrief),
  tags: z.array(z.object({ id: z.string(), name: z.string(), question_count: z.number() })),
  grammar: z.array(grammarBriefSchema),
  folders: z.array(folderBrief).default([]),
});
export type Facets = z.infer<typeof facetsSchema>;

export type QuestionInput = {
  category: z.infer<typeof categorySchema>;
  question_type: string | null;
  prompt_ja: string | null;
  stem_ja: string;
  target_text: string | null;
  passage_ja: string | null;
  options: { text_ja: string }[];
  correct_position: number | null;
  difficulty: number;
  reading: string | null;
  translation_id: string | null;
  explanation: string | null;
  grammar_ids: string[];
  tags: string[];
  verification_status?: Verification | null;
  change_note?: string | null;
  generated_fields?: Partial<Record<GeneratedField, "ai_generated" | "analyzer">>;
  audio_asset_id?: string | null;
  image_asset_id?: string | null;
  folder_id?: string | null;
};

export const ANSWER_ORIGIN_LABEL: Record<AnswerOrigin, string> = {
  source_document: "Kunci dari dokumen sumber",
  user_verified: "Kunci diverifikasi user",
  ai_suggested: "AI Suggested Answer (Requires Verification)",
  unknown: "Kunci jawaban belum ada",
};

export const VERIFICATION_LABEL: Record<Verification, string> = {
  unverified: "Belum diverifikasi",
  needs_review: "Perlu ditinjau",
  verified: "Terverifikasi",
  rejected: "Ditolak",
};

export const DIFFICULTY_LABEL: Record<number, string> = {
  1: "Sangat mudah",
  2: "Mudah",
  3: "Sedang",
  4: "Sulit",
  5: "Sangat sulit",
};

export const QUESTION_TYPES: { value: string; label: string; category?: string }[] = [
  { value: "kanji_reading", label: "Cara baca kanji (漢字読み)", category: "kanji" },
  { value: "orthography", label: "Penulisan kanji (表記)", category: "kanji" },
  { value: "context", label: "Kosakata sesuai konteks (文脈規定)", category: "vocabulary" },
  { value: "paraphrase", label: "Sinonim/parafrase (言い換え類義)", category: "vocabulary" },
  { value: "usage", label: "Penggunaan kata (用法)", category: "vocabulary" },
  { value: "fill_blank", label: "Isian grammar (文法形式の判断)", category: "grammar" },
  { value: "sentence_order", label: "Menyusun kalimat (文の組み立て)", category: "grammar" },
  { value: "text_grammar", label: "Grammar wacana (文章の文法)", category: "grammar" },
  { value: "comprehension", label: "Pemahaman bacaan (内容理解)", category: "reading" },
  { value: "integrated", label: "Bacaan terpadu (統合理解)", category: "reading" },
  { value: "info_retrieval", label: "Mencari informasi (情報検索)", category: "reading" },
  { value: "listening_task", label: "Pemahaman tugas (課題理解)", category: "listening" },
  { value: "listening_point", label: "Pemahaman poin (ポイント理解)", category: "listening" },
  { value: "listening_summary", label: "Pemahaman garis besar (概要理解)", category: "listening" },
  { value: "quick_response", label: "Respons cepat (即時応答)", category: "listening" },
  { value: "listening_integrated", label: "Pemahaman terpadu (統合理解)", category: "listening" },
];

export type GeneratedField = "reading" | "translation_id" | "explanation";

// ---- Question Bank berbasis folder (GET /questions/bank-summary)
export const SECTIONS = ["mojigoi", "bunpou", "dokkai", "choukai"] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_INFO: Record<Section, { ja: string; name: string; sub: string }> = {
  mojigoi: { ja: "文字・語彙", name: "Moji-goi", sub: "Kanji & Kosakata" },
  bunpou: { ja: "文法", name: "Bunpou", sub: "Tata Bahasa / Grammar" },
  dokkai: { ja: "読解", name: "Dokkai", sub: "Pemahaman Bacaan" },
  choukai: { ja: "聴解", name: "Choukai", sub: "Pemahaman Pendengaran" },
};

const bankSectionSchema = z.object({ key: z.enum(SECTIONS), total: z.number(), answered: z.number() });

export const bankFolderSchema = z.object({
  id: z.string().nullable(),
  name: z.string(),
  path: z.string(),
  parent_id: z.string().nullable(),
  jlpt_level: z.number().nullable().default(null),
  question_count: z.number(),
  answered_count: z.number(),
  bookmarked_count: z.number(),
  sections: z.array(bankSectionSchema),
  category_counts: z.record(z.string(), z.number()),
  unclassified_count: z.number().default(0),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
});
export type BankFolder = z.infer<typeof bankFolderSchema>;

export const bankSummarySchema = z.object({
  folders: z.array(bankFolderSchema),
  unfiled: bankFolderSchema,
  total_folders: z.number(),
  total_questions: z.number(),
  answered_questions: z.number(),
  bookmarked_questions: z.number(),
  needs_classification: z.number(),
});
export type BankSummary = z.infer<typeof bankSummarySchema>;
