# Pemilih bahasa + tema global (GlobalHeaderControls)

## Audit sebelum perubahan
- i18n: `src/lib/i18n/auth-i18n.tsx` (kamus `src/locales/{id,en,ja}.json`, localStorage `manabi.locale`). Tiap halaman (Analytics, Practice, Mock, Tutor, Import, Planner) membungkus diri dengan provider sendiri dan menaruh `LanguageSelect` besar (44px, 15px) di hero, jadi state bahasa per halaman terpisah dan halaman lain tidak punya pemilih.
- Tema: next-themes (`ThemeProvider` di root layout, localStorage `theme`), `ThemeToggle` di pill topbar.

## Perubahan
- `components/common/global-header-controls.tsx`: satu komponen, pemilih bahasa lalu tombol tema, sejajar di kanan atas.
- `components/auth/language-select.tsx`: `LanguageSwitcher` ringkas (tinggi 36px, HP 34px, font 12.5px/12px, bendera 16px, chevron 14px). id/testid `login-language` dipertahankan.
- `components/common/theme-toggle.tsx`: tombol bulat 36px, label menu ikut bahasa (`language.theme*` di locale).
- `I18nProvider` dipasang sekali di AppShell (dan layout auth). Provider bersarang di halaman kini hanya meneruskan konteks induk, jadi hanya ada satu state bahasa.
- AppShell topbar: avatar (hanya layar kecil) lalu GlobalHeaderControls di pojok kanan. Layout login/register memakai komponen yang sama.
- Pemilih bahasa per halaman di 6 hero dihapus, begitu juga CSS `.login-lang` dan `.manabi-topbar-pill` lama. Token `--hc-*` di `.manabi-header-controls` (globals.css) untuk ukuran/warna light dan dark.

## Tidak berubah
- Sistem i18n dan tema tetap yang lama (tidak dibuat ulang), backend, navigasi, desain halaman.

## Tes
- `e2e/header-controls.mjs` 136/136: 14 halaman + login/register (satu kontrol, 34-38px, font 12-13px, sejajar, pojok kanan atas, tanpa overflow), bahasa tersimpan antar halaman (navigasi klien dan reload), tema gelap tersimpan, menu tema ikut bahasa, tablet 900px dan HP 390px tidak bertabrakan dengan tombol navigasi.
- Regresi lulus: login 43/43, dashboard 22/22, branding 45/45, analytics, document-import, mock-exam, practice-center, study-planner, tutor.
