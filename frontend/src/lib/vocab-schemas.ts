import { z } from "zod";
import { activeIntl, tNowRaw } from "./i18n/runtime";

export const LEVELS = [5, 4, 3, 2, 1] as const;
export const VOCAB_CHANGED_EVENT = "vocab:changed";
export function emitVocabChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VOCAB_CHANGED_EVENT));
}

const statusSchema = z.enum(["new", "learning", "familiar", "mastered"]);
const originSchema = z.enum(["source", "ai_generated", "user", "analyzer"]);

export const exampleSchema = z.object({
  ja: z.string(),
  reading: z.string().nullable().optional(),
  en: z.string().nullable().optional(),
  id: z.string().nullable().optional(),
  id_origin: originSchema.nullable().optional(),
  source: z.string(),
  source_ref: z.string().nullable().optional(),
  tokens: z.array(z.object({ s: z.string(), r: z.string().nullable().optional() })).default([]),
});
export type VocabExample = z.infer<typeof exampleSchema>;

export const srsSchema = z.object({
  due_at: z.string().nullable(),
  interval_days: z.number(),
  repetitions: z.number(),
  correct_count: z.number(),
  incorrect_count: z.number(),
});

export const wordSchema = z.object({
  vocabulary_id: z.string().nullable(),
  card_id: z.string().nullable(),
  term: z.string(),
  reading: z.string(),
  romaji: z.string().nullable(),
  meaning_id: z.string().nullable(),
  meaning_id_origin: originSchema.nullable(),
  meanings_en: z.array(z.string()),
  category: z.string().nullable(),
  category_label: z.string().nullable(),
  jlpt_level: z.number().nullable(),
  level_source: z.enum(["waller_list", "user"]).nullable(),
  set_id: z.string().nullable(),
  set_number: z.number().nullable(),
  position: z.number().nullable(),
  in_collection: z.boolean(),
  source: z.enum(["manual", "automatic"]).nullable(),
  status: statusSchema.nullable(),
  bookmarked: z.boolean(),
  added_at: z.string().nullable(),
  example: exampleSchema.nullable(),
  srs: srsSchema.nullable().optional(),
});
export type VocabWord = z.infer<typeof wordSchema>;

export const wordListSchema = z.object({ items: z.array(wordSchema), total: z.number() });

export const detailSchema = wordSchema.extend({
  pos: z.array(z.string()),
  examples: z.array(exampleSchema),
  questions: z.array(z.object({ id: z.string(), code: z.string().nullable(), snippet: z.string(), sentence: z.string().nullable().optional() })),
  note: z.string().nullable(),
  attribution: z.string(),
});
export type VocabDetail = z.infer<typeof detailSchema>;

export const levelStatSchema = z.object({
  level: z.number(),
  code: z.string(),
  database_total: z.number(),
  sets: z.number(),
  collected: z.number(),
  mastered: z.number(),
  learning: z.number(),
  new: z.number(),
});

export const overviewSchema = z.object({
  database_total: z.number(),
  collection_total: z.number(),
  mastered: z.number(),
  learning: z.number(),
  familiar: z.number(),
  new: z.number(),
  bookmarked: z.number(),
  due_now: z.number(),
  reviewed_today: z.number(),
  progress_pct: z.number(),
  levels: z.array(levelStatSchema),
  manual: z.number(),
  automatic: z.number(),
  no_level: z.number(),
  attribution: z.string(),
});
export type VocabOverview = z.infer<typeof overviewSchema>;

export const setSchema = z.object({
  id: z.string(),
  level: z.number(),
  number: z.number(),
  title: z.string().nullable(),
  personal: z.boolean(),
  word_count: z.number(),
  collected: z.number(),
  mastered: z.number(),
  learning: z.number(),
  progress_pct: z.number(),
  last_activity: z.string().nullable(),
});
export type VocabSet = z.infer<typeof setSchema>;
export const setListSchema = z.object({ items: z.array(setSchema) });

export const translateSchema = z.object({ filled: z.number(), remaining: z.number(), llm_model: z.string().nullable() });
export const studySchema = z.object({ mode: z.string(), items: z.array(wordSchema) });
export const gradeSchema = z.object({ word: wordSchema, auto_mastered: z.boolean() });
export const importSchema = z.object({ created: z.number(), duplicates: z.number(), errors: z.array(z.string()) });
export const progressSchema = z.object({
  overview: overviewSchema,
  status_by_level: z.array(levelStatSchema),
  due_by_day: z.array(z.object({ date: z.string(), due: z.number() })),
});

export const STATUS_LABEL: Record<string, string> = {
  new: "Baru",
  learning: "Sedang dipelajari",
  familiar: "Sudah familiar",
  mastered: "Dikuasai",
};
export const STATUS_TONE: Record<string, string> = {
  new: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  learning: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  familiar: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  mastered: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
};

export function setLabel(s: { number: number; title?: string | null }) {
  return `${tNowRaw("kt.setLabel", { n: String(s.number).padStart(2, "0") })}${s.title ? ` · ${s.title}` : ""}`;
}

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return tNowRaw("kt.never");
  return new Date(iso).toLocaleDateString(activeIntl(), { day: "numeric", month: "short", year: "numeric" });
}
