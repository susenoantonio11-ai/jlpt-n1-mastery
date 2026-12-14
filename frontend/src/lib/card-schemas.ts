import { z } from "zod";
import { localizedMap } from "./i18n/runtime";

export const cardKindSchema = z.enum(["vocabulary", "kanji"]);
export type CardKind = z.infer<typeof cardKindSchema>;

export const cardSchema = z.object({
  id: z.string(),
  kind: cardKindSchema,
  term: z.string(),
  reading: z.string(),
  meaning_id: z.string(),
  details: z.record(z.string(), z.unknown()),
  note: z.string().nullable(),
  source_question_id: z.string().nullable(),
  origin: z.string(),
  created_at: z.string(),
  srs: z
    .object({
      due_at: z.string().nullable(),
      interval_days: z.number(),
      repetitions: z.number(),
      correct_count: z.number(),
      incorrect_count: z.number(),
    })
    .nullable(),
  status: z.enum(["new", "learning", "familiar", "mastered"]).default("new"),
  bookmarked: z.boolean().default(false),
  difficulty: z.number().nullable().default(null),
  tags: z.array(z.string()).default([]),
  context_count: z.number().default(0),
  jlpt_level: z.number().nullable().default(null),
  jlpt_level_estimated: z.boolean().default(false),
});
export type StudyCard = z.infer<typeof cardSchema>;
export type CollectionStatus = StudyCard["status"];

export const cardListSchema = z.object({
  items: z.array(cardSchema),
  total: z.number(),
});
export const cardBulkOutSchema = z.object({
  created: z.number(),
  updated: z.number(),
  items: z.array(cardSchema),
});
export const cardStatsSchema = z.object({
  vocabulary: z.number(),
  kanji: z.number(),
  due_now: z.number(),
  new: z.number(),
  reviewed_today: z.number(),
  vocabulary_week: z.number().default(0),
  kanji_week: z.number().default(0),
  due_next_24h: z.number().default(0),
  favorite: z.number().default(0),
});
export type CardStats = z.infer<typeof cardStatsSchema>;

export type CardInput = {
  kind: CardKind;
  term: string;
  reading?: string;
  meaning_id: string;
  details?: Record<string, unknown>;
  note?: string | null;
  source_question_id?: string | null;
  from_ai?: boolean;
};

export const CARD_KIND_LABEL: Record<CardKind, string> = localizedMap("enum.cardKind", ["vocabulary", "kanji"]);

export const srsKindStatsSchema = z.object({
  kind: cardKindSchema,
  total: z.number(),
  new: z.number(),
  due_now: z.number(),
  learning: z.number(),
  mature: z.number(),
  reviewed_today: z.number(),
  not_mastered: z.number(),
  by_status: z.record(z.string(), z.number()),
  accuracy: z.number().nullable(),
  reviews_total: z.number(),
  avg_ease: z.number().nullable(),
  forecast: z.array(z.object({ date: z.string(), count: z.number() })),
});
export type SrsKindStats = z.infer<typeof srsKindStatsSchema>;

export const studyHistorySchema = z.object({
  days: z.array(
    z.object({ date: z.string(), vocabulary: z.number(), kanji: z.number(), correct: z.number(), total: z.number() }),
  ),
  active_days: z.number(),
  streak: z.number(),
  total: z.number(),
  recent: z.array(
    z.object({
      card_id: z.string(),
      kind: cardKindSchema,
      term: z.string(),
      reading: z.string(),
      grade: z.string(),
      interval_after: z.number(),
      reviewed_at: z.string(),
    }),
  ),
});
export type StudyHistory = z.infer<typeof studyHistorySchema>;
