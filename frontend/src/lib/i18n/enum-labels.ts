"use client";

import { categoryName } from "@/lib/labels";
import type { Category } from "@/lib/schemas";
import { useI18n, type I18nKey } from "./auth-i18n";

/** Label enum (status verifikasi, asal kunci, kesulitan, kategori) dalam bahasa yang dipilih. */
export function useEnumLabels() {
  const { t, locale } = useI18n();
  const k = (key: string) => t(`enum.${key}` as I18nKey);
  return {
    verification: (v: string) => k(`verification.${v}`),
    answerOrigin: (v: string) => k(`answerOrigin.${v}`),
    difficulty: (n: number | string) => k(`difficulty.${n}`),
    origin: (v: string) => k(`origin.${v}`),
    questionType: (v: string | null | undefined) => k(`qtype.${v ?? "unknown"}`),
    category: (c: Category) => categoryName(c, locale),
  };
}
