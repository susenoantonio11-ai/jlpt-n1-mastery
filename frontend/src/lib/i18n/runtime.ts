import en from "@/locales/en.json";
import id from "@/locales/id.json";
import ja from "@/locales/ja.json";

/**
 * Inti i18n tanpa React: kamus, bahasa aktif, dan penerjemah untuk dipakai di luar komponen
 * (callback async, peta label konstanta). Bahasa aktif diset oleh I18nProvider.
 */
export const LOCALES = ["id", "en", "ja"] as const;
export type RuntimeLocale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: RuntimeLocale = "en";

export type Dict = typeof id;
export const DICTS: Record<RuntimeLocale, Dict> = { id, en, ja };
export type TVars = Record<string, string | number>;

export function lookup(dict: Dict, key: string): string | undefined {
  let cur: unknown = dict;
  for (const part of key.split(".")) {
    if (cur && typeof cur === "object" && part in cur) cur = (cur as Record<string, unknown>)[part];
    else return undefined;
  }
  return typeof cur === "string" ? cur : undefined;
}

export function interpolate(text: string, vars?: TVars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

let activeLocale: RuntimeLocale = DEFAULT_LOCALE;
export function setActiveLocale(l: RuntimeLocale) {
  activeLocale = l;
}
export function getActiveLocale(): RuntimeLocale {
  return activeLocale;
}

export function translate(locale: RuntimeLocale, key: string, vars?: TVars): string {
  return interpolate(lookup(DICTS[locale], key) ?? lookup(DICTS[DEFAULT_LOCALE], key) ?? key, vars);
}

/** Terjemahkan dengan bahasa aktif terakhir. Aman dipakai di callback async dan di luar komponen. */
export function tNowRaw(key: string, vars?: TVars): string {
  return translate(activeLocale, key, vars);
}

/**
 * Peta label yang mengikuti bahasa aktif: tiap properti adalah getter ke `${prefix}.${key}`.
 * Dipakai untuk konstanta label lama (STATUS_LABEL dsb.) supaya semua pemakainya ikut berganti bahasa.
 */
export function localizedMap<K extends string>(prefix: string, keys: readonly K[]): Record<K, string> & Record<string, string | undefined> {
  const obj = {} as Record<string, string>;
  for (const k of keys) {
    Object.defineProperty(obj, k, { enumerable: true, get: () => tNowRaw(`${prefix}.${k}`) });
  }
  return obj as Record<K, string> & Record<string, string | undefined>;
}

/** Daftar {value, label} dengan label yang mengikuti bahasa aktif. */
export function localizedOptions<T extends { value: string }>(prefix: string, items: readonly T[]): (T & { label: string })[] {
  return items.map((it) => {
    const o = { ...it } as T & { label: string };
    Object.defineProperty(o, "label", { enumerable: true, get: () => tNowRaw(`${prefix}.${it.value}`) });
    return o;
  });
}

/** Daftar objek dengan `label` yang mengikuti bahasa aktif: label = `${prefix}.${item[keyField]}`. */
export function localizedList<T extends object, F extends keyof T>(prefix: string, keyField: F, items: readonly T[]): (T & { label: string })[] {
  return items.map((it) => {
    const o = { ...it } as T & { label: string };
    Object.defineProperty(o, "label", { enumerable: true, get: () => tNowRaw(`${prefix}.${String(it[keyField])}`) });
    return o;
  });
}

/** Locale Intl untuk bahasa aktif (format tanggal/angka di luar komponen). */
export function activeIntl(): string {
  return { id: "id-ID", en: "en-US", ja: "ja-JP" }[activeLocale];
}
