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
