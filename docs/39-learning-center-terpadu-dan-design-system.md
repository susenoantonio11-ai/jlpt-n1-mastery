# 39. Learning Center terpadu dan MANABI Design System (Desember 2026)

Spesifikasi: paket `08_LEARNING_CENTER_INTEGRATION` (mockup `01_Learning_Center_Integrated_Dashboard.png`).

## Ringkasan
- Learning Materials tidak lagi halaman/menu terpisah. Semua fungsinya ada di dashboard Learning Center (`/practice`):
  hero + tab (Study, Choukai Studio, Vocabulary & Kanji, Exam Center), Learning Mode, **Learning Setup** (dulu
  "Practice Settings") di kiri, Learning Materials di kanan, toggle AI-suggested answers dan Adaptive Practice,
  lalu progres dan sesi terakhir.
- Menu sidebar "Learning Materials" dihapus. `/practice/materials?level=&cats=` diarahkan (redirect) ke `/practice`
  dengan level dan kategori yang sama. Halaman materi `/practice/materials/{id}` tetap ada dan menyorot Learning Center.
- Exam Center tetap memakai komponen lama (`PracticeCenter variant="exam"`) sampai redesign tahap berikutnya.

## State (satu sumber)
| State | Dipakai oleh |
| --- | --- |
| `mode` (learning/random/review/bookmark) | kartu Learning Mode, hitung soal, Start Learning |
| `level` (N5 sampai N1) | Learning Setup, katalog, hitung soal, Start Learning |
| `cats` (multi) | Learning Category **dan** chip filter materi (state yang sama), daftar materi, hitung, Start |
| `count` | stepper Number of Questions, Start Learning |
| `selected` materi | baris materi (klik = pilih, chevron = buka materi), hitung, Start |
| `unverified`, `adaptive`, `difficulty`, `fresh` | toggle bawah dan Advanced Options |

URL mencerminkan setup (`?mode=&level=&cats=&count=`), tautan lama `?category=` dari Planner/Analytics tetap jalan.
Level terakhir disimpan di perangkat (`localStorage manabi.lc.level`).

## API (dipakai ulang, tanpa mesin soal baru)
- `GET /learning-materials/catalog?level=&q=&include_unverified_keys=`: hanya materi yang ditransfer dari Question Bank
  dan `published`. Tambahan backward-compatible: `jlpt_level`, `source`, `file_type`, `source_note`, `published_at`
  per materi, `category_materials` (jumlah materi per kategori untuk chip), pencarian `q` di server.
- `POST /learning-materials/session/count`: jumlah soal yang cocok dengan Learning Setup (aturan sama dengan Start).
- `POST /learning-materials/session`: field opsional baru `mode`, `count`, `material_ids`, `include_unverified_keys`,
  `recommend`, `difficulty`. Default = perilaku lama (mode Learning, semua soal, resume sesi yang sama). Sesi tetap
  `ExamSession` di mesin Practice yang sama, jadi jawaban, skor, SRS, bookmark, analytics dan riwayat tidak berubah.
  Hanya mode Study yang di-resume. Mode Review/Bookmarks memakai scope yang sama dengan Practice (`_mode_scope`).
- Learner tidak punya kontrol admin (import audio, detect Mondai, review, publish). Materi 聴解 muncul setelah paket
  Choukai disimpan ke Question Bank dan ditransfer.

## MANABI Design System (`md-*`)
- Token dan kelas di `frontend/src/app/globals.css` bagian "MANABI Design System" (`.md-scope`, terang dan gelap).
- Komponen React di `frontend/src/components/manabi`: `Breadcrumb`, `PageHero`, `PageTabs`, `SectionTitle`, `Panel`,
  `ModeCard`, `SegmentedControl`, `CheckTile`, `FilterChip`, `NumberStepper`, `ToggleOption`, `EmptyState`,
  `SkeletonBlock`, `StatTile`.
- Halaman berikutnya cukup membungkus isinya dengan `.md-scope` dan memakai komponen ini. Warna baru ditambah sebagai
  token, bukan literal di komponen.
- Latar Learning Center: tema `learning-fuji` (gambar Fuji momiji yang sama dengan Analytics, sebagai pita kanan atas
  yang memudar ke krem).

## Test
- `backend/tests/test_question_bank_workflow.py::test_learning_center_setup_count_mode_materials_and_search`.
