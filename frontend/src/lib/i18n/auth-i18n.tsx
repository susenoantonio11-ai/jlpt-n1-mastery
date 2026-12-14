"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import en from "@/locales/en.json";
import id from "@/locales/id.json";
import ja from "@/locales/ja.json";

/**
 * i18n kecil untuk halaman login/register. Sumber teks satu-satunya adalah file locale lokal
 * (src/locales/*.json), jadi ganti bahasa instan, tanpa reload, dan tidak memanggil API apa pun.
 * Email/password tidak pernah melewati modul ini.
 */
export const AUTH_LOCALES = ["id", "en", "ja"] as const;
export type AuthLocale = (typeof AUTH_LOCALES)[number];
export const DEFAULT_AUTH_LOCALE: AuthLocale = "id";
export const AUTH_LOCALE_STORAGE_KEY = "manabi.locale";

/** Label bahasa ditulis dalam bahasanya sendiri (native), tidak ikut diterjemahkan. */
export const AUTH_LOCALE_LABELS: Record<AuthLocale, string> = {
  id: "Bahasa Indonesia",
  en: "English",
  ja: "日本語",
};

type Dict = typeof id;
const DICTS: Record<AuthLocale, Dict> = { id, en, ja };

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
export type AuthKey = Leaves<Dict>;

function lookup(dict: Dict, key: string): string | undefined {
  let cur: unknown = dict;
  for (const part of key.split(".")) {
    if (cur && typeof cur === "object" && part in cur) cur = (cur as Record<string, unknown>)[part];
    else return undefined;
  }
  return typeof cur === "string" ? cur : undefined;
}

function isLocale(v: unknown): v is AuthLocale {
  return typeof v === "string" && (AUTH_LOCALES as readonly string[]).includes(v);
}

type Ctx = { locale: AuthLocale; setLocale: (l: AuthLocale) => void; t: (key: AuthKey) => string };
const AuthI18nContext = createContext<Ctx | null>(null);

export function AuthI18nProvider({ children }: { children: ReactNode }) {
  // Render server selalu "id" (default), lalu pilihan tersimpan dipulihkan setelah mount.
  const [locale, setLocaleState] = useState<AuthLocale>(DEFAULT_AUTH_LOCALE);

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(AUTH_LOCALE_STORAGE_KEY);
    } catch {
      // localStorage bisa diblokir (mode privat tertentu): tetap pakai default
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memulihkan preferensi dari localStorage setelah hydration
    if (isLocale(saved)) setLocaleState(saved);
  }, []);

  // <html lang> mengikuti bahasa aktif. Saat keluar dari halaman auth, kembalikan ke nilai semula.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.lang;
    root.lang = locale;
    return () => {
      root.lang = previous;
    };
  }, [locale]);

  const setLocale = useCallback((l: AuthLocale) => {
    setLocaleState(l);
    try {
      window.localStorage.setItem(AUTH_LOCALE_STORAGE_KEY, l);
    } catch {
      // abaikan, pilihan tetap berlaku sampai halaman ditutup
    }
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      locale,
      setLocale,
      // Fallback ke Bahasa Indonesia lalu ke key-nya sendiri bila teks belum ada
      t: (key) => lookup(DICTS[locale], key) ?? lookup(DICTS[DEFAULT_AUTH_LOCALE], key) ?? key,
    }),
    [locale, setLocale],
  );

  return <AuthI18nContext.Provider value={value}>{children}</AuthI18nContext.Provider>;
}

export function useAuthI18n(): Ctx {
  const ctx = useContext(AuthI18nContext);
  if (!ctx) throw new Error("useAuthI18n harus dipakai di dalam AuthI18nProvider");
  return ctx;
}
