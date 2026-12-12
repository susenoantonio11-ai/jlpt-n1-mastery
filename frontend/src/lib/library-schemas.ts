import { z } from "zod";
import { cardCollectionSchema } from "./collect-schemas";

export const libQuestionSchema = z.object({
  id: z.string(),
  code: z.string(),
  category: z.string(),
  stem_ja: z.string(),
  folder_name: z.string().nullable(),
});

export const vocabEntrySchema = z.object({
  word: z.string(),
  reading: z.string(),
  meaning_id: z.string(),
  note_id: z.string().nullable(),
  question_count: z.number(),
  audio_count: z.number(),
  card_id: z.string().nullable(),
  origin: z.string(),
  status: z.string().nullable().optional(),
  pos: z.string().nullable().optional(),
  jlpt: z.number().nullable().optional(),
});
export type VocabEntry = z.infer<typeof vocabEntrySchema>;

export const vocabListSchema = z.object({ items: z.array(vocabEntrySchema), total: z.number() });

export const vocabDetailSchema = vocabEntrySchema.extend({
  questions: z.array(libQuestionSchema),
  audios: z.array(z.object({ id: z.string(), title: z.string() })),
  meanings_en: z.array(z.string()).default([]),
  pos_label: z.string().nullable().optional(),
  collection: cardCollectionSchema.nullable().optional(),
});
export type VocabDetail = z.infer<typeof vocabDetailSchema>;

export const kanjiEntrySchema = z.object({
  character: z.string(),
  onyomi: z.array(z.string()),
  kunyomi: z.array(z.string()),
  meaning_id: z.string().nullable(),
  meaning_en: z.string().nullable().optional(),
  jlpt: z.number().nullable().optional(),
  strokes: z.number().nullable().optional(),
  frequency: z.number().nullable().optional(),
  question_count: z.number(),
  card_id: z.string().nullable(),
  origin: z.string().nullable(),
  status: z.string().nullable().optional(),
});
export type KanjiEntry = z.infer<typeof kanjiEntrySchema>;

export const kanjiListSchema = z.object({
  items: z.array(kanjiEntrySchema),
  total: z.number(),
  with_info: z.number(),
  attribution: z.string().default(""),
});

const tokenSchema = z.object({ s: z.string(), r: z.string().nullable().optional() });
const wordItem = z.object({ word: z.string(), reading: z.string().optional().default(""), meaning_id: z.string().optional().default("") });

export const kanjiNoteSchema = z.object({
  explanation_id: z.string().nullable(),
  meaning_id: z.string().nullable(),
  examples: z.array(z.object({ ja: z.string(), id: z.string().optional().default(""), tokens: z.array(tokenSchema) })),
  synonyms: z.array(wordItem),
  antonyms: z.array(wordItem),
  related_kanji: z.array(z.object({ character: z.string(), reason_id: z.string().optional().default("") })),
  tips: z.array(z.object({ title: z.string(), body: z.string() })),
  origin: z.string(),
  llm_model: z.string().nullable(),
  updated_at: z.string(),
});
export type KanjiNote = z.infer<typeof kanjiNoteSchema>;

export const kanjiDetailSchema = kanjiEntrySchema.extend({
  words: z.array(z.string()),
  vocabulary: z.array(vocabEntrySchema),
  questions: z.array(libQuestionSchema),
  grade: z.number().nullable().optional(),
  radical: z.object({ number: z.number(), character: z.string().nullable(), name_en: z.string().nullable() }).nullable().optional(),
  meanings_en: z.array(z.string()).default([]),
  kunyomi_plain: z.array(z.string()).default([]),
  common_words: z.array(z.object({ word: z.string(), reading: z.string(), meaning_en: z.string() })).default([]),
  same_radical: z.array(z.object({ character: z.string(), meaning_en: z.string() })).default([]),
  note: kanjiNoteSchema.nullable().optional(),
  attribution: z.string().default(""),
  has_reference: z.boolean().default(false),
  collection: cardCollectionSchema.nullable().optional(),
});
export type KanjiDetail = z.infer<typeof kanjiDetailSchema>;

export const ORIGIN_LABEL: Record<string, string> = {
  user: "Dicek user",
  ai_generated: "Dari AI, perlu dicek",
  reference: "Referensi",
};
