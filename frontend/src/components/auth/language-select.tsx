"use client";

import { ChevronDown } from "lucide-react";
import { AUTH_LOCALE_LABELS, AUTH_LOCALES, useAuthI18n, type AuthLocale } from "@/lib/i18n/auth-i18n";

/** Bendera bulat kecil untuk tiap bahasa (SVG sederhana, dekoratif). */
function Flag({ locale }: { locale: AuthLocale }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="manabi-lang-flag">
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
 * Pemilih bahasa global MANABI (satu-satunya). Dipakai lewat GlobalHeaderControls di topbar semua
 * halaman aplikasi dan di panel login/register. <select> native supaya bisa dipakai dengan keyboard
 * dan dibacakan screen reader. Ukuran dan warna diatur token --hc-* di .manabi-header-controls.
 */
export function LanguageSwitcher() {
  const { locale, setLocale, t } = useAuthI18n();
  return (
    <div className="manabi-lang">
      <Flag locale={locale} />
      <select
        id="login-language"
        data-testid="login-language"
        aria-label={t("language.label")}
        value={locale}
        onChange={(e) => setLocale(e.target.value as AuthLocale)}
      >
        {AUTH_LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {AUTH_LOCALE_LABELS[l]}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="manabi-lang-chevron" />
    </div>
  );
}
