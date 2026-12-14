# Practice Center MANABI (tema gion-festival)

Redesign `/practice` sesuai mockup "MANABI Practice Center Festival Dashboard" dari antonio. Hanya frontend.
Database, endpoint backend, auth, routing dan alur sesi latihan tidak diubah.

## Struktur yang dipakai
- Halaman `src/app/(app)/practice/page.tsx` (tidak berubah) merender `components/practice/practice-center.tsx`.
- Sidebar dan topbar global tetap (Practice Center aktif di sidebar).
- Latar `public/themes/gion-festival-background.webp` (gambar bersih "Dreamy Japanese Riverside Festival Panorama"),
  entri `gion-festival` di `components/theme/scene-backdrop.tsx` (scrollAway, daun momiji 10).
- i18n kamus yang sama dengan Login dan Analytics: `src/lib/i18n/auth-i18n.tsx` + namespace `practice` di
  `src/locales/{id,en,ja}.json`. Pemilih bahasa di kanan atas hero.

## Design tokens
Satu kelompok di `globals.css` pada `.manabi-practice`: `--pc-hero-height` (40vh), warna (`--pc-accent`, `--pc-title`,
`--pc-text`, `--pc-muted`, `--pc-card`, `--pc-selected-*`), radius (`--pc-radius`, `--pc-radius-lg`), bayangan, cahaya
judul (`--pc-glow*`) dan posisi pemandangan (`--pc-scene-position`, `--pc-scene-position-lg`, `--pc-scene-height-mobile`).
Varian gelap di `.dark .manabi-practice`.

## Fitur ke sumber data
| Fitur | Sumber |
| --- | --- |
| Mode Belajar/Ujian/Review/Acak/Bookmark | `PracticeCreate.mode`, timer ujian `time_limit_minutes` |
| Kategori multi-pilih + jumlah per kategori | `GET /practice/availability` `by_category`, filter `categories` |
| Level JLPT + jumlah per level, soal tanpa level | `availability.by_level`, `unleveled`, filter `level` (level folder) |
| Kesulitan 1-5 multi-pilih | filter `difficulty` |
| Jumlah soal (1 sampai min(100, soal cocok)) | `POST /practice/count` `matching`, batas API 100 |
| Kunci saran AI | filter `include_unverified_keys`, jumlah `availability.unverified_keys` |
| Rekomendasi adaptif | `PracticeCreate.recommend` (aturan, tanpa model bahasa) |
| Mulai Latihan | `POST /practice/sessions` lalu `/practice/session/{id}`, nonaktif bila 0 soal cocok |
| Statistik dan riwayat | availability, `/questions/bank-summary`, `/practice/sessions` |

## State
Skeleton saat memuat, pesan Question Bank kosong, error availability dengan Coba lagi, pesan bila filter kosong atau
jumlah melebihi soal yang cocok, mode gelap, `prefers-reduced-motion`.

## Tes
`e2e/practice-center.mjs` 7/7 (data API, tata letak, filter dihitung server, tanpa overflow 1024/390, sesi dibuat,
40/60 + bahasa en/ja + tombol nonaktif, reduced motion). Catatan: `e2e/phase5.mjs` sudah gagal di main sebelum PR ini
(mencari teks lama "Ringkasan bank soal").
