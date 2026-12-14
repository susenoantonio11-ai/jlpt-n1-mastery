# Analytics MANABI (tema fuji-temple)

Redesign halaman `/analytics` sesuai mockup antonio. Hanya frontend. Database, API backend, autentikasi,
perhitungan statistik, logika SM-2 dan routing tidak diubah.

## Tata letak
- 40% atas pemandangan Fuji dan kuil musim gugur (`public/themes/fuji-temple-background.webp`, gambar bersih dari antonio),
  60% bawah dashboard. Proporsi diatur lewat CSS variable `--an-hero-height` di `.manabi-analytics` (globals.css).
- Format Kosakata & Kanji: ikon merah, judul "Analytics", subjudul Jepang 学習アナリティクス dengan BrushLine.
- Pemilih bahasa id/en/ja memakai sistem i18n dari halaman login (`src/lib/i18n/auth-i18n.tsx`, kamus
  `src/locales/*.json`, namespace `analytics`). Tidak ada API terjemahan. Pilihan disimpan di `localStorage` `manabi.locale`.

## Sumber data
Semua angka dari `GET /api/v1/analytics?range_days=N` yang sudah ada.
- KPI: `total_answered`, `accuracy_pct`, `active_days`, `srs.due_now` (prioritas tinggi jika >= 10, sama dengan ambang server).
- Perubahan vs periode sebelumnya: panggilan kedua dengan `range_days = 2N`, lalu hari-hari sebelum N hari terakhir
  dijumlahkan dari `daily[]`. Rentang 1 tahun tidak punya pembanding karena API dibatasi 365 hari.
- Aktivitas harian (benar/salah, per minggu jika > 31 hari), akurasi per minggu (`weekly[]`), per kategori
  (`categories[]`), donut SM-2 (`srs.mature/young/new`), perkiraan review, tingkat kesulitan, grammar, soal lemah, mock.
- Analisis pembelajaran: kekuatan/kelemahan dihitung dari kategori dengan minimal 10 jawaban, plus insight teks dari server
  (insight server hanya berbahasa Indonesia, diberi catatan di en/ja).

## State
Loading skeleton, empty state per kartu (termasuk SM-2 bila belum ada kartu dilacak), error dengan tombol Coba lagi,
mode gelap dan terang, animasi masuk (mati di `prefers-reduced-motion`).

## Ekspor
- Excel: `src/lib/xlsx-lite.ts` membuat .xlsx di browser tanpa dependensi (8 sheet: Ringkasan, Harian, Mingguan,
  Kategori, SM-2, Grammar, Soal lemah, Mock).
- PDF: dialog cetak browser ("Simpan sebagai PDF") dengan CSS `@media print` khusus.

## Tes
`e2e/analytics.mjs` 7/7 (KPI = API, layout 40/60, rentang, bahasa, Excel, empty state SM-2, gelap + mobile tanpa overflow).
`e2e/phase6.mjs` dan `e2e/login.mjs` tetap lulus.
