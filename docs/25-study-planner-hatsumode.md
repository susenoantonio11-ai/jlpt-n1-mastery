# Study Planner: redesign Hatsumode malam (40/60)

## Ringkasan
- Tema scene baru `hatsumode-night` (`frontend/public/themes/hatsumode-night-background.webp`, gambar "Midnight Shrine Celebration Under Maple Leaves" dari antonio).
- Jam digital "00:00" pada gambar diganti jam analog dengan jarum jam dan jarum menit menunjuk tepat ke angka 12. Bagian gambar lain tidak diubah.
- Layout 40% hero pemandangan, 60% workspace. Rasio diatur satu token `--sp-hero-ratio` di `.manabi-hatsumode` (globals.css).
- LanguageSelect (id/en/ja) di kanan atas hero. Namespace i18n `planner` untuk judul, tab, banner SRS, statistik, empty state, dialog hapus.
- Dark mode dan mobile (390px tanpa overflow horizontal).

## Yang tidak berubah
- Tidak ada perubahan DB, API backend, auth, SM-2, routing.
- Semua angka (streak, sesi selesai, terlewat, menit minggu ini, jumlah review SRS jatuh tempo) tetap dari endpoint yang sudah ada.
- Fitur stage 1 (rencana, kalender, generator, progres, ekspor .ics, pengaturan) tetap.

## Keterbatasan
- Isi tab (Beranda, daftar rencana, kalender, generator, progres, integrasi, pengaturan) masih berbahasa Indonesia. Yang diterjemahkan baru bingkai halaman.
- Tema lama `oshogatsu` dibiarkan di THEMES (tidak dipakai).

## Tes
- `e2e/study-planner.mjs` 10/10 (scene hatsumode-night, tab row di 33-50% tinggi viewport, ganti bahasa en/ja/id).
- `tsc --noEmit` dan eslint bersih.
