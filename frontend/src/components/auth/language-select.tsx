"use client";

import { ChevronDown, Globe } from "lucide-react";
import { AUTH_LOCALE_LABELS, AUTH_LOCALES, useAuthI18n, type AuthLocale } from "@/lib/i18n/auth-i18n";

/**
 * Pemilih bahasa halaman login. Memakai <select> native supaya otomatis bisa dipakai dengan
 * keyboard (Tab, panah, Enter) dan dibacakan screen reader tanpa ARIA tambahan.
 */
export function LanguageSelect() {
  const { locale, setLocale, t } = useAuthI18n();
  return (
    <div className="login-lang relative inline-flex items-center">
      <Globe aria-hidden className="pointer-events-none absolute left-3 size-4 text-[var(--login-accent)]" />
      <select
        id="login-language"
        data-testid="login-language"
        aria-label={t("language.label")}
        value={locale}
        onChange={(e) => setLocale(e.target.value as AuthLocale)}
        className="h-10 cursor-pointer appearance-none rounded-full border border-[var(--login-input-border)] bg-[var(--login-input-bg)]/90 py-0 pr-9 pl-9 text-sm font-semibold text-[var(--login-text)] shadow-[0_4px_14px_rgb(90_50_30/0.08)] transition-colors hover:border-[var(--login-gold)] focus-visible:border-[var(--login-accent)] focus-visible:ring-[3px] focus-visible:ring-[var(--login-accent)]/15 focus-visible:outline-none"
      >
        {AUTH_LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {AUTH_LOCALE_LABELS[l]}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 size-4 text-[var(--login-text-muted)]" />
    </div>
  );
}
