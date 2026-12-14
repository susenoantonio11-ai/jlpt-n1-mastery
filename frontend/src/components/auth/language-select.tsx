"use client";

import { ChevronDown } from "lucide-react";
import { AUTH_LOCALE_LABELS, AUTH_LOCALES, useAuthI18n, type AuthLocale } from "@/lib/i18n/auth-i18n";

/** Bendera bulat kecil untuk tiap bahasa (SVG sederhana, dekoratif). */
function Flag({ locale }: { locale: AuthLocale }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-5 shrink-0 overflow-hidden rounded-full shadow-[0_0_0_1px_rgb(0_0_0/0.08)]">
      <defs>
        <clipPath id={`flag-clip-${locale}`}>
          <circle cx="10" cy="10" r="10" />
        </clipPath>
      </defs>
      <g clipPath={`url(#flag-clip-${locale})`}>
        {locale === "ja" && (
          <>
            <rect width="20" height="20" fill="#fff" />
            <circle cx="10" cy="10" r="4.6" fill="#d0202e" />
          </>
        )}
        {locale === "id" && (
          <>
            <rect width="20" height="10" fill="#d0202e" />
            <rect y="10" width="20" height="10" fill="#fff" />
          </>
        )}
        {locale === "en" && (
          <>
            <rect width="20" height="20" fill="#26407a" />
            <path d="M0 0 L20 20 M20 0 L0 20" stroke="#fff" strokeWidth="4" />
            <path d="M0 0 L20 20 M20 0 L0 20" stroke="#c8202f" strokeWidth="1.6" />
            <path d="M10 0 V20 M0 10 H20" stroke="#fff" strokeWidth="6" />
            <path d="M10 0 V20 M0 10 H20" stroke="#c8202f" strokeWidth="3.4" />
          </>
        )}
      </g>
    </svg>
  );
}

/**
 * Pemilih bahasa halaman login. Memakai <select> native supaya otomatis bisa dipakai dengan
 * keyboard (Tab, panah, Enter) dan dibacakan screen reader tanpa ARIA tambahan.
 */
export function LanguageSelect() {
  const { locale, setLocale, t } = useAuthI18n();
  return (
    <div className="login-lang relative inline-flex items-center">
      <span className="pointer-events-none absolute left-3.5 flex">
        <Flag locale={locale} />
      </span>
      <select
        id="login-language"
        data-testid="login-language"
        aria-label={t("language.label")}
        value={locale}
        onChange={(e) => setLocale(e.target.value as AuthLocale)}
        className="h-11 cursor-pointer appearance-none rounded-full border border-white bg-white py-0 pr-10 pl-11 text-[15px] font-medium text-[var(--login-text)] shadow-[0_4px_16px_rgb(120_60_50/0.12)] transition-shadow hover:shadow-[0_6px_20px_rgb(120_60_50/0.16)] focus-visible:ring-[3px] focus-visible:ring-[var(--login-accent)]/20 focus-visible:outline-none"
      >
        {AUTH_LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {AUTH_LOCALE_LABELS[l]}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3.5 size-[18px] text-[var(--login-text)]" />
    </div>
  );
}
