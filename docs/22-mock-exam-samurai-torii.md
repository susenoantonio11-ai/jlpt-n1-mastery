# Mock Examination MANABI (tema samurai-torii)

Redesign lobi `/mock-exam` sesuai mockup "Autumn MANABI Mock Examination Dashboard" dari antonio. Hanya frontend.
Database, endpoint backend, auth, routing, dan halaman sesi `/mock-exam/session/[id]` tidak diubah.

## Arsitektur yang dipakai
- `app/(app)/mock-exam/page.tsx` merender `components/practice/mock-exam.tsx` (lobi). Sidebar dan topbar global tetap.
- Latar `public/themes/samurai-torii-background.webp` (gambar bersih dari antonio), tema `samurai-torii` di
  `components/theme/scene-backdrop.tsx`. Tema lama `samurai` tetap dipakai halaman sesi.
- i18n kamus yang sama dengan Login, Analytics dan Practice Center (`lib/i18n/auth-i18n.tsx`, namespace `mock`
  di `locales/{id,en,ja}.json`). Tidak memakai API terjemahan, jadi tidak ada API key di frontend.

## Design tokens (`.manabi-mock` di globals.css)
`--scene-height` (40vh), `--workspace-min-height`, `--sidebar-width`, `--panel-opacity`, `--content-max-width`,
`--hero-position` (+ versi mobile), `--maple-accent`, `--brand-maroon`, ditambah warna `--mx-*`. Varian gelap di `.dark .manabi-mock`.

## Fitur ke API
| Fitur | Sumber |
| --- | --- |
| Level N5-N1, sumber soal, folder, dokumen, folder audio | `POST /practice/mock/availability` |
| Format ujian, jumlah soal, waktu per bagian, aturan lulus | `availability.blueprint` + `by_category` |
| Waktu resmi/kustom (input menit hanya aktif di kustom, 5-300) | `time_mode`, `custom_minutes` |
| Audio Choukai (aktif hanya jika 聴解 dipilih) | `audio_folder_id` |
| Mulai Ujian (nonaktif dengan alasan: bagian kosong, dokumen belum dipilih, menit salah, < 10 soal) | `POST /practice/mock` |
| Riwayat, statistik | `GET /practice/sessions` (mode mock) |

## Tes
`e2e/mock-exam.mjs` 9/9 (tambah cek 40/60, kolom kanan rata bawah, bahasa en/ja).
