"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import en from "@/locales/en.json";
import id from "@/locales/id.json";
import ja from "@/locales/ja.json";

/**
 * i18n kecil MANABI (login/register dan Analytics). Sumber teks satu-satunya adalah file locale
 * lokal (src/locales/*.json), jadi ganti bahasa instan, tanpa reload, dan tidak memanggil API apa pun.
 * Pilihan bahasa disimpan di localStorage "manabi.locale" dan dipakai bersama semua halaman ini.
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

/** Nilai untuk placeholder {nama} di dalam teks locale. */
export type TVars = Record<string, string | number>;
type Ctx = { locale: AuthLocale; setLocale: (l: AuthLocale) => void; t: (key: AuthKey, vars?: TVars) => string };

function interpolate(text: string, vars?: TVars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
const AuthI18nContext = createContext<Ctx | null>(null);

/**
 * Satu sumber bahasa untuk seluruh aplikasi. Provider dipasang sekali di AppShell dan di layout auth.
 * Bila halaman membungkus dirinya lagi dengan provider ini, provider dalam hanya meneruskan konteks
 * induk, jadi tidak pernah ada state bahasa terpisah per halaman.
 */
export function AuthI18nProvider({ children }: { children: ReactNode }) {
  const parent = useContext(AuthI18nContext);
  if (parent) return <>{children}</>;
  return <RootI18nProvider>{children}</RootI18nProvider>;
}

function RootI18nProvider({ children }: { children: ReactNode }) {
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
      t: (key, vars) => interpolate(lookup(DICTS[locale], key) ?? lookup(DICTS[DEFAULT_AUTH_LOCALE], key) ?? key, vars),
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

/** Nama umum (dipakai halaman selain login). */
export const I18nProvider = AuthI18nProvider;
export const useI18n = useAuthI18n;
export type Locale = AuthLocale;
export type I18nKey = AuthKey;
/** Locale Intl untuk format angka dan tanggal. */
export const INTL_LOCALE: Record<AuthLocale, string> = { id: "id-ID", en: "en-US", ja: "ja-JP" };
