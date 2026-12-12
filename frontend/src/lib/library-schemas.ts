import { z } from "zod";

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
});
export type VocabEntry = z.infer<typeof vocabEntrySchema>;

export const vocabListSchema = z.object({ items: z.array(vocabEntrySchema), total: z.number() });

export const vocabDetailSchema = vocabEntrySchema.extend({
  questions: z.array(libQuestionSchema),
  audios: z.array(z.object({ id: z.string(), title: z.string() })),
});
export type VocabDetail = z.infer<typeof vocabDetailSchema>;

export const kanjiEntrySchema = z.object({
  character: z.string(),
  onyomi: z.array(z.string()),
  kunyomi: z.array(z.string()),
  meaning_id: z.string().nullable(),
  question_count: z.number(),
  card_id: z.string().nullable(),
  origin: z.string().nullable(),
});
export type KanjiEntry = z.infer<typeof kanjiEntrySchema>;

export const kanjiListSchema = z.object({
  items: z.array(kanjiEntrySchema),
  total: z.number(),
  with_info: z.number(),
});

export const kanjiDetailSchema = kanjiEntrySchema.extend({
  words: z.array(z.string()),
  vocabulary: z.array(vocabEntrySchema),
  questions: z.array(libQuestionSchema),
});
export type KanjiDetail = z.infer<typeof kanjiDetailSchema>;

export const ORIGIN_LABEL: Record<string, string> = {
  user: "Dicek user",
  ai_generated: "Dari AI, perlu dicek",
  reference: "Referensi",
};
