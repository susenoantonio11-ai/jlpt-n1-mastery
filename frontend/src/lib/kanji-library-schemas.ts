import { z } from "zod";
import { localizedList } from "./i18n/runtime";

/** Skema API Kanji Library per level JLPT (/kanji-library). Level 1-5 = N1-N5, 0 = di luar daftar Waller. */

export const KANJI_LEVELS = [5, 4, 3, 2, 1, 0] as const;
export const levelLabel = (l: number | null) => (l === null || l === 0 ? "Di luar daftar" : `N${l}`);

export const kanjiStatusSchema = z.enum(["not_started", "learning", "mastered", "review"]);
export type KanjiStatus = z.infer<typeof kanjiStatusSchema>;
export const STATUS_LABEL: Record<KanjiStatus, string> = {
  not_started: "Belum dipelajari",
  learning: "Sedang dipelajari",
  mastered: "Sudah dikuasai",
  review: "Perlu diulang",
};
export const STATUS_ORDER: KanjiStatus[] = ["not_started", "learning", "mastered", "review"];

const origin = z.enum(["source", "ai_generated", "user", "analyzer"]);

export const levelStatSchema = z.object({
  level: z.number(),
  total: z.number(),
  studied: z.number(),
  not_studied: z.number(),
  learning: z.number(),
  review: z.number(),
  mastered: z.number(),
  bookmarked: z.number(),
  progress_pct: z.number(),
});
export type LevelStat = z.infer<typeof levelStatSchema>;

export const kanjiOverviewSchema = z.object({
  levels: z.array(levelStatSchema),
  total: z.number(),
  outside_total: z.number(),
  studied: z.number(),
  mastered: z.number(),
  review: z.number(),
  bookmarked: z.number(),
  progress_pct: z.number(),
  level_note: z.string(),
  attribution: z.string(),
});
export type KanjiOverview = z.infer<typeof kanjiOverviewSchema>;

export const kanjiCardSchema = z.object({
  character: z.string(),
  level: z.number().nullable(),
  meaning_id: z.string().nullable(),
  meaning_id_origin: origin.nullable(),
  meanings_en: z.array(z.string()),
  onyomi: z.array(z.string()),
  kunyomi: z.array(z.string()),
  stroke_count: z.number().nullable(),
  frequency: z.number().nullable(),
  category: z.string().nullable(),
  grade: z.number().nullable(),
  status: kanjiStatusSchema,
  bookmarked: z.boolean(),
  validation_status: z.string(),
});
export type KanjiCard = z.infer<typeof kanjiCardSchema>;

export const kanjiCardListSchema = z.object({
  items: z.array(kanjiCardSchema),
  total: z.number(),
  page: z.number(),
  page_size: z.number(),
});

const readingSchema = z.object({ reading: z.string(), plain: z.string(), romaji: z.string() });
const exampleSchema = z.object({
  ja: z.string(),
  reading: z.string().nullable(),
  romaji: z.string().nullable(),
  en: z.string().nullable(),
  id: z.string().nullable(),
  id_origin: origin.nullable(),
  vocab_level: z.number().nullable(),
  source: z.string(),
  source_ref: z.string().nullable(),
});
export type KanjiExample = z.infer<typeof exampleSchema>;

export const kanjiFullSchema = kanjiCardSchema.extend({
  radical_number: z.number().nullable(),
  radical: z.string().nullable(),
  radical_name: z.string().nullable(),
  old_jlpt_level: z.number().nullable(),
  on: z.array(readingSchema),
  kun: z.array(readingSchema),
  words: z.array(exampleSchema),
  sentences: z.array(exampleSchema),
  stroke: z
    .object({ stroke_count: z.number(), matches_reference: z.boolean(), asset_path: z.string(), has_video: z.boolean() })
    .nullable(),
  level_sources: z.array(z.object({ source: z.string(), scheme: z.string(), level: z.number(), note: z.string().nullable() })),
  sources: z.array(z.object({ code: z.string(), name: z.string(), url: z.string(), license: z.string(), version: z.string().nullable() })),
  issues: z.array(z.string()),
  notes: z.array(z.string()),
  card_id: z.string().nullable(),
  srs: z
    .object({
      due_at: z.string().nullable(),
      interval_days: z.number(),
      repetitions: z.number(),
      correct_count: z.number(),
      incorrect_count: z.number(),
    })
    .nullable(),
  level_note: z.string(),
});
export type KanjiFull = z.infer<typeof kanjiFullSchema>;

export const reviewOutSchema = z.object({
  status: kanjiStatusSchema,
  due_at: z.string().nullable(),
  interval_days: z.number(),
  auto_mastered: z.boolean(),
});

export const translateOutSchema = z.object({ filled: z.number(), remaining: z.number(), llm_model: z.string().nullable() });

export const quizSchema = z.object({
  questions: z.array(
    z.object({
      character: z.string(),
      mode: z.enum(["meaning", "reading"]),
      prompt: z.string(),
      options: z.array(z.string()),
      answer_index: z.number(),
      hint: z.string().nullable(),
    }),
  ),
  pool: z.number(),
});
export type KanjiQuiz = z.infer<typeof quizSchema>;

export const studyListSchema = z.object({ items: z.array(kanjiFullSchema), total_due: z.number() });

export type Grade = "again" | "hard" | "good" | "easy";
export const GRADES: { g: Grade; label: string }[] = localizedList("enum.grade", "g", [
  { g: "again" as Grade },
  { g: "hard" as Grade },
  { g: "good" as Grade },
  { g: "easy" as Grade },
]);

/** Event global supaya statistik bawah ikut diperbarui setelah status, bookmark, atau review berubah. */
export const KANJI_CHANGED_EVENT = "manabi:kanji-changed";
export const notifyKanjiChanged = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(KANJI_CHANGED_EVENT));
};

/** Ringkas arti: Indonesia (jika ada) lalu Inggris. */
export const shortMeaning = (k: Pick<KanjiCard, "meaning_id" | "meanings_en">, n = 2) =>
  k.meaning_id || k.meanings_en.slice(0, n).join(", ");
