# 33. Content Studio sebagai pusat upload + Media Library per JLPT N5-N1

Status: diimplementasikan Desember 2026, di atas PR 82 (doc 32). Sumber: "MANABI Resources Studio Master"
(master prompt, diagram, kode referensi, checklist QA) dan prototype UI Content Studio (index.html, styles.css,
app.js, screenshot). Prototype hanya acuan tampilan. Semua data di UI berasal dari API, tanpa data contoh.

## Ringkasan perubahan

- Content Studio memakai lima tab sesuai prototype: Import & Process, Processing Queue, Review & Edit, Publish,
  Content Library (Admin). Panel Import Settings: JLPT Level wajib (N5-N1), kategori multi-select
  漢字/言葉/文法/読解/聴解 (Select All, Clear All, minimal satu), Material Title wajib, Target Folder, konfirmasi hak
  pakai, izin AI (bila AI aktif). Lalu How It Works dan Recent Imports dengan jumlah soal per kategori yang nyata.
- Start Import & Process: upload ke S3 lewat jalur yang sudah ada, registrasi materi, simpan level + kategori,
  lampirkan file paket, lalu `POST /content-studio/items/{id}/process` memulai ekstraksi dokumen dan transkripsi
  audio/video. Hasil selalu draft.
- Media Library (`/media`) kini katalog informasi saja: tab JLPT N5/N4/N3/N2/N1, satu kartu per materi published,
  jumlah soal per kategori dan per section resmi JLPT, tombol buka di Learning Center. Tidak ada upload, proses,
  review, publish, maupun isi soal.
- Pengelola file lama (folder, upload, transkripsi) pindah ke Content Studio > File Manager
  (`/resources/content-studio/files`, admin). Tautan lama `/media?folder=`/`?asset=` milik admin diarahkan ke sana.
- Publish gate: level JLPT kini WAJIB (blocking). Peringatan baru: soal di luar kategori target ("scope").
- Ubah level materi yang sudah terbit: konfirmasi di UI, dicatat `content.level_changed` di audit log, kartu pindah
  grup tanpa menyalin file. Mengosongkan level materi published ditolak 409.

## Inventory upload (audit global)

| Lokasi sekarang | Fungsi upload | Komponen | API/service | Tindakan | Test |
|---|---|---|---|---|---|
| Content Studio > Import & Process | dokumen, audio, video, gambar, paket | `content-studio/import-panel.tsx` | `/uploads/presign` + `/imports/documents/blob`, `/media/assets/blob`, `/content-studio/*` | **Pusat upload baru** | `test_content_studio.py` |
| Media Library `/media` (dulu) | upload media, folder, transkripsi | `media/media-library.tsx` | `/media/*` | Dipindah ke Content Studio > File Manager (admin). `/media` kini katalog | `test_media.py`, library test |
| Document Import `/import` | upload dokumen + ekstraksi | `import/import-center.tsx` | `/imports/*` | Tetap ada, admin-only, bagian Content Studio (menu menyorot Content Studio) | `test_imports.py` |
| Import grammar `/grammar/import` | upload dokumen grammar | `grammar/grammar-import.tsx` | `/grammar/imports/*` | Tetap, admin-only, bagian Content Studio | `test_grammar*` |
| Import Choukai `/media/chokai` | audio + gambar soal choukai | `media/chokai-import.tsx` | `/media/*`, `/questions` | Tetap, admin-only, bagian Content Studio (picker boleh upload) | `test_media.py` |
| Choukai Studio (Learning Center) `/practice/choukai/[id]/studio` | upload PDF soal | `choukai/choukai-studio.tsx` | `/imports/documents*` | **Upload dihapus**, kini hanya pilih PDF yang sudah ada + tautan ke Content Studio | `test_choukai_api.py` |
| Question Bank form soal | upload audio/gambar baru | `media/media-picker.tsx` via `questions/question-form.tsx` | `/media/*` | **Jadi picker baca-saja** (prop `allowUpload` hanya untuk alat Content Studio) | manual |
| Vocabulary Mining | file teks pribadi untuk menambang kosakata | `vocab/vocab-mine.tsx` | dibaca di browser | **Exception**: bukan konten belajar terpusat, user-generated. Tidak diubah, perlu keputusan pemilik | - |

Backend upload API, storage S3, worker, dan validasi tidak ada yang dihapus. Semua endpoint upload tetap admin-only.

## Pemetaan JLPT (versi `jlpt-2010-v1`, `backend/app/services/jlpt_sections.py`)

| Level | Section resmi | Kategori internal |
|---|---|---|
| N1, N2 | 言語知識（文字・語彙・文法）・読解 | kanji, vocabulary, grammar, reading |
| N1, N2 | 聴解 | listening |
| N3, N4, N5 | 言語知識（文字・語彙） | kanji, vocabulary |
| N3, N4, N5 | 言語知識（文法）・読解 | grammar, reading |
| N3, N4, N5 | 聴解 | listening |

Lima kategori MANABI adalah taxonomy internal. 漢字 masuk 文字・語彙, bukan section tersendiri.

## API dan data

- Migrasi `c3a7d5e1f2b8`: tambah kolom nullable `learning_materials.target_categories` (varchar[]). Tidak ada data
  diubah. Rollback: `alembic downgrade 948c9f9b4050`.
- `PATCH /content-studio/items/{id}`: field baru `target_categories` (minimal satu, urutan baku), `folder_id`.
- `POST /content-studio/items/{id}/process` (admin): mulai ekstraksi untuk dokumen (utama, question_document,
  answer_key) dan transkripsi untuk audio/video (utama, primary_audio, video_source). Idempotent: job aktif dipakai
  ulang, file yang sudah diproses dilewati. Kategori target dan level disimpan di `extraction_jobs.meta`.
- `StudioItem` kini memuat `target_categories`, `category_counts` (jumlah soal nyata per kategori),
  `out_of_scope_count`, `level_source`.
- `GET /media/library?level&category&q` (semua user login): kartu materi published dengan level, jumlah per kategori
  (hanya soal berkunci terverifikasi), section resmi, tipe aset. Tanpa teks soal, pilihan, kunci, atau transkrip.
  `GET /media/published` lama tetap ada.

## Latar Question Bank yang dipakai ulang

Sumber asli: `frontend/src/components/questions/question-bank.tsx` memakai
`<SceneBackdrop theme="fuji-koi" />` (`frontend/src/components/theme/scene-backdrop.tsx`, gambar
`frontend/public/themes/fuji-koi-background.webp`) dan `<VkOrnaments />`
(`frontend/src/components/cards/vk-dashboard.tsx`) di dalam wrapper `.manabi-glass`.
Dipakai ulang (tanpa mengubah Question Bank) di:
`frontend/src/components/content-studio/content-studio.tsx` dan `content-detail.tsx`.
Media Library memakai tema `media-fuji` yang sudah dipakai halaman Media Library sebelumnya.

## Test

- `backend/tests/test_content_studio.py`: kategori multi-select (validasi, urutan), proses dari Content Studio
  (hak pakai wajib, idempotent, meta job), soal di luar kategori ditandai, level wajib di publish gate, Media Library
  grup N3 otomatis, jumlah = soal berkunci, section resmi N3 vs N2, tidak ada kebocoran isi soal, learner 403 pada
  proses, perubahan level setelah terbit tercatat di audit log, transkripsi audio tidak digandakan.
- Full suite backend, `npm run lint`, `npm run build` dijalankan sebelum merge.

## Batasan

- Ekstraksi dokumen tetap per langkah: berjalan selama tab Processing Queue, halaman detail, atau halaman review
  Document Import terbuka (tidak ada worker latar untuk dokumen).
- Kategori target belum dikirim ke prompt AI. Saat ini disimpan di meta job dan dipakai untuk menandai soal di luar
  target. Section/question order dari mapping belum disimpan per soal.
- Vocabulary Mining (file pribadi) belum dipindah, menunggu keputusan pemilik.
