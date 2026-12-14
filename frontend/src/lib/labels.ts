import type { Category } from "./schemas";

export const CATEGORY_LABEL: Record<Category, { id: string; ja: string }> = {
  kanji: { id: "Kanji", ja: "漢字" },
  vocabulary: { id: "Kosakata", ja: "語彙" },
  grammar: { id: "Tata Bahasa", ja: "文法" },
  reading: { id: "Membaca", ja: "読解" },
  listening: { id: "Mendengar", ja: "聴解" },
};

export const PLAN_KIND_LABEL: Record<string, string> = {
  grammar: "Tata bahasa",
  vocabulary: "Kosakata",
  kanji: "Kanji",
  reading: "Membaca",
  listening: "Mendengar",
  review: "Review",
  mock_exam: "Mock exam",
};

export const MODE_LABEL: Record<string, string> = {
  learning: "Mode belajar",
  exam: "Mode ujian",
  review: "Mode review",
  random: "Acak",
  bookmark: "Bookmark",
  mock: "Mock exam",
};

/* ===== Label per bahasa (id/en/ja) untuk tampilan yang mengikuti pemilih bahasa global ===== */
type L3 = { id: string; en: string; ja: string };
type Loc = keyof L3;

const CATEGORY_L3: Record<Category, L3> = {
  kanji: { id: "Kanji", en: "Kanji", ja: "漢字" },
  vocabulary: { id: "Kosakata", en: "Vocabulary", ja: "語彙" },
  grammar: { id: "Tata Bahasa", en: "Grammar", ja: "文法" },
  reading: { id: "Membaca", en: "Reading", ja: "読解" },
  listening: { id: "Mendengar", en: "Listening", ja: "聴解" },
};
const PLAN_KIND_L3: Record<string, L3> = {
  grammar: { id: "Tata bahasa", en: "Grammar", ja: "文法" },
  vocabulary: { id: "Kosakata", en: "Vocabulary", ja: "語彙" },
  kanji: { id: "Kanji", en: "Kanji", ja: "漢字" },
  reading: { id: "Membaca", en: "Reading", ja: "読解" },
  listening: { id: "Mendengar", en: "Listening", ja: "聴解" },
  review: { id: "Review", en: "Review", ja: "復習" },
  mock_exam: { id: "Mock exam", en: "Mock exam", ja: "模擬試験" },
};
const MODE_L3: Record<string, L3> = {
  learning: { id: "Mode belajar", en: "Learning mode", ja: "学習モード" },
  exam: { id: "Mode ujian", en: "Exam mode", ja: "試験モード" },
  review: { id: "Mode review", en: "Review mode", ja: "復習モード" },
  random: { id: "Acak", en: "Random", ja: "ランダム" },
  bookmark: { id: "Bookmark", en: "Bookmark", ja: "ブックマーク" },
  mock: { id: "Mock exam", en: "Mock exam", ja: "模擬試験" },
};
/** Nama kategori soal dalam bahasa aktif. */
export const categoryName = (c: Category, l: Loc) => CATEGORY_L3[c]?.[l] ?? c;
export const planKindName = (k: string, l: Loc) => PLAN_KIND_L3[k]?.[l] ?? k;
export const modeName = (m: string, l: Loc) => MODE_L3[m]?.[l] ?? m;
