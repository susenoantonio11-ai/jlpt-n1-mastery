# AI Tutor: redesign Momiji musim gugur (40% hero / 60% workspace)

Halaman `/tutor` mengikuti mockup antonio "MANABI AI Tutor Amid Autumn Japan" dengan gambar bersih
"Autumn Japan Landscape with Soft Space". Frontend saja: tidak ada perubahan database, API, autentikasi,
routing, atau logika lain.

## Audit (yang dipakai ulang)
- API yang sudah ada: `GET /ai/status` (kuota `used_last_24h`/`daily_limit`), `GET /ai/tutor/conversations`,
  `GET /ai/tutor/conversations/{id}`, `POST /ai/tutor/messages`, `DELETE /ai/tutor/conversations/{id}`,
  `GET /questions/{id}` untuk `?question=`.
- Konteks level/topik tetap dikirim sebagai baris `[Konteks: JLPT N3 · Kanji 漢字]` di awal pesan, hanya bila
  berubah. Format ini tidak ikut diterjemahkan supaya riwayat lama dan backend tetap konsisten.
- i18n: `I18nProvider` + kamus `src/locales/{id,en,ja}.json` namespace `tutor`, pemilih bahasa `LanguageSelect`.
- Maskot `TutorMascot` dan `BrushStroke` dipakai ulang.

## Yang berubah
- Tema baru `tutor-autumn` (`public/themes/tutor-autumn-background.webp`, 128 KB) di `SceneBackdrop`, daun momiji 12.
- Token CSS di `.manabi-tutor-v2` (globals.css). Satu titik konfigurasi: `--ai-hero-ratio: 0.4`,
  `--ai-workspace-ratio` dihitung otomatis. Token lain: lebar riwayat desktop/tablet, posisi gambar, blur, warna panel.
- Hero 40% (judul, マナビ　先生, maskot, deskripsi, pemilih bahasa), workspace 60% setinggi sisa layar di desktop.
- Kartu contoh pertanyaan sekarang hanya mengisi kolom pertanyaan dan memberi fokus. Pesan baru terkirim
  setelah user menekan Kirim atau Enter.
- Pencarian riwayat: judul, lalu isi percakapan. Isi diambil lewat `GET /ai/tutor/conversations/{id}` hanya saat
  ada kata kunci (minimal 2 huruf), dibatasi 30 percakapan terbaru, dan disimpan di memori halaman.
- Mobile: riwayat menjadi panel yang bisa dibuka lewat tombol "Riwayat (n)".
- Jawaban AI dirender aman: teks biasa lewat React, hanya `**tebal**` dan `` `kode` `` yang diubah jadi elemen.
  Tidak ada HTML mentah.
- Kuota berasal dari `/ai/status`. Bila AI belum aktif, panel menulis "Kuota AI belum tersedia" (tanpa angka).
- Daftar pesan menggulir di dalam panelnya saja (sebelumnya `scrollIntoView` ikut menggulir jendela).

## Test
- `e2e/tutor.mjs` 8/8: tema, posisi workspace 33-47% tinggi layar dan muat di 900px, kuota sama dengan
  `/ai/status`, kartu contoh tidak mengirim otomatis, konteks tersimpan, cari judul dan isi, hapus dengan dialog,
  1024 dan 390 tanpa overflow, riwayat mobile bisa dibuka, reduced motion, pemilih bahasa id/en/ja.
- `tsc --noEmit` dan eslint bersih.

## Catatan
- Jawaban AI di e2e memakai `AI_PROVIDER=mock`. Jawaban Gemini asli di produksi tidak diuji dari sandbox.
- Pencarian isi melebihi 30 percakapan terbaru butuh endpoint pencarian di backend (belum ada, tidak dibuat).
