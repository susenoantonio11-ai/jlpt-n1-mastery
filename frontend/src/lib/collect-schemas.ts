import { z } from "zod";
import { cardSchema } from "./card-schemas";

export const collectKindSchema = z.enum(["vocabulary", "kanji"]);
export type CollectKind = z.infer<typeof collectKindSchema>;

export const STATUS_LABEL: Record<string, string> = {
  new: "Baru",
  learning: "Sedang dipelajari",
  familiar: "Sudah familiar",
  mastered: "Dikuasai",
};

export const SOURCE_LABEL: Record<string, string> = {
  question_bank: "Bank Soal",
  reading: "Bacaan (Dokkai)",
  import: "Import dokumen",
  practice: "Latihan",
  tutor: "AI Tutor",
  library: "Library",
  other: "Lainnya",
};

export const POS_OPTIONS: { value: string; label: string }[] = [
  { value: "noun", label: "Nomina (名詞)" },
  { value: "suru-verb", label: "Nomina + する (サ変)" },
  { value: "verb", label: "Verba (動詞)" },
  { value: "i-adj", label: "Adjektiva-i (形容詞)" },
  { value: "na-adj", label: "Adjektiva-na (形容動詞)" },
  { value: "no-adj", label: "Nomina + の" },
  { value: "adverb", label: "Adverbia (副詞)" },
  { value: "expression", label: "Ungkapan (表現)" },
  { value: "conjunction", label: "Konjungsi (接続詞)" },
  { value: "pre-noun", label: "Prenomina (連体詞)" },
  { value: "other", label: "Lainnya" },
];

export const identifySchema = z.object({
  text: z.string(),
  selection_type: z.enum(["kanji", "word", "compound", "inflected", "expression", "phrase", "kana", "unknown"]),
  recommended: collectKindSchema.nullable(),
  options: z.array(collectKindSchema),
  confident: z.boolean(),
  lemma: z.string(),
  reading: z.string(),
  pos: z.string().nullable(),
  pos_label: z.string().nullable(),
  in_dictionary: z.boolean(),
  kanji: z.array(
    z.object({ character: z.string(), meaning_en: z.string().nullable(), jlpt: z.number().nullable(), in_reference: z.boolean() }),
  ),
  reason_id: z.string(),
});
export type Identify = z.infer<typeof identifySchema>;

export const contextSchema = z.object({
  id: z.string(),
  selected_text: z.string(),
  sentence: z.string().nullable(),
  sentence_reading: z.string().nullable(),
  translation_id: z.string().nullable(),
  translation_origin: z.string().nullable(),
  source_module: z.string(),
  source_label: z.string().nullable(),
  question_id: z.string().nullable(),
  document_id: z.string().nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
});
export type CollectContext = z.infer<typeof contextSchema>;

export const dictionarySchema = z.object({
  found: z.boolean(),
  source: z.string(),
  readings: z.array(z.string()),
  other_readings: z.array(z.object({ readings: z.array(z.string()), meanings_en: z.array(z.string()), pos: z.array(z.string()) })),
  meanings_en: z.array(z.string()),
  pos: z.array(z.string()),
  pos_label: z.string().nullable(),
  jlpt: z.number().nullable(),
  onyomi: z.array(z.string()),
  kunyomi: z.array(z.string()),
  strokes: z.number().nullable(),
  grade: z.number().nullable(),
  frequency: z.number().nullable(),
  radical: z.object({ number: z.number(), character: z.string().nullable(), name_en: z.string().nullable() }).nullable(),
  common_words: z.array(z.object({ word: z.string(), reading: z.string(), meaning_en: z.string() })),
  attribution: z.string(),
});
export type DictionaryInfo = z.infer<typeof dictionarySchema>;

export const previewSchema = z.object({
  kind: collectKindSchema,
  selected_text: z.string(),
  term: z.string(),
  reading: z.string(),
  romaji: z.string().nullable(),
  dictionary: dictionarySchema,
  sentence: z.string().nullable(),
  sentence_reading: z.string().nullable(),
  duplicate: z.object({ card: cardSchema, same_context: z.boolean() }).nullable(),
});
export type Preview = z.infer<typeof previewSchema>;

const wordMeaning = z.object({ word: z.string(), meaning_id: z.string() });
export type WordMeaning = z.infer<typeof wordMeaning>;
const example = z.object({ ja: z.string(), id: z.string() });
export type Example = z.infer<typeof example>;

export const enrichSchema = z.object({
  meaning_id: z.string(),
  context_meaning_id: z.string(),
  sentence_translation_id: z.string(),
  usage_id: z.string(),
  examples: z.array(example),
  collocations: z.array(wordMeaning),
  synonyms: z.array(wordMeaning),
  antonyms: z.array(wordMeaning),
  reading_guess: z.string(),
  pos_guess: z.string(),
  uncertain: z.array(z.string()),
  llm_model: z.string().nullable(),
});
export type Enrich = z.infer<typeof enrichSchema>;

export const saveOutSchema = z.object({
  card: cardSchema,
  created: z.boolean(),
  action: z.string(),
  context_added: z.boolean(),
  library_url: z.string(),
});
export type SaveOut = z.infer<typeof saveOutSchema>;

export const recentSchema = z.object({
  items: z.array(z.object({ card: cardSchema, last_context: contextSchema.nullable() })),
});

export const cardCollectionSchema = z.object({ card: cardSchema, contexts: z.array(contextSchema) });
export type CardCollection = z.infer<typeof cardCollectionSchema>;

/** Sumber seleksi: modul tempat teks Jepang ditampilkan. */
export type CollectSource = {
  module: "question_bank" | "reading" | "import" | "practice" | "tutor" | "library" | "other";
  questionId?: string | null;
  documentId?: string | null;
  label?: string | null;
};

/** Event global supaya Kanji/Kosakata Library memuat ulang tanpa refresh halaman. */
export const COLLECT_SAVED_EVENT = "collect:saved";

/** Simpan cepat ke Favorit: notice 保存済み (baru) atau 言葉あり (sudah ada). */
export const quickSaveOutSchema = z.object({
  status: z.enum(["saved", "exists"]),
  notice: z.string(),
  card: cardSchema,
  library_url: z.string(),
});
