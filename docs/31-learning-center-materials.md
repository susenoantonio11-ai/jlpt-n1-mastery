# 31. Learning Center: Learning Materials dan Learning Workspace

## Audit sebelum coding (main 938d088)

| Area | Temuan |
|---|---|
| Learning Center | Route `/practice` → `PracticeCenter variant="learning"` (`components/practice/practice-center.tsx`). Exam Center `/exam` memakai komponen yang sama (`variant="exam"`). |
| Document Import | Tabel `documents` (file di S3, `storage_key`), `extraction_jobs` (status, `pages` = unit teks per halaman dengan penanda `[[HALAMAN n]]`), `extracted_questions` → `questions.source_document_id`. API `/imports/*`. |
| Media Library | Tabel `media_folders` (folder bersama, `jlpt_level` 1-5 atau NULL), `media_assets` (audio/video/gambar di S3, transkrip AI di `transcript_segments`), `transcription_jobs` / `transcripts` / `transcript_segments` / `transcript_topics` (worker Whisper). API `/media/*`, `/transcriptions/*`. |
| Level JLPT | Hanya `media_folders.jlpt_level`. Practice memfilter level lewat folder soal. |
| S3 + PostgreSQL | Browser upload langsung ke S3 (presigned POST), lalu backend mendaftarkan metadata (`/imports/documents/blob`, `/media/assets/blob`). Postgres hanya metadata. |
| Question Bank | Route `/questions`, `/questions/[id]`, API `/questions/*`, mesin sesi `practice_service` (`exam_sessions`, `user_answers`), komponen `QuestionBody`, `FuriganaText`, `CategoryBadge`, `AnswerOriginBadge`, `AudioPlayer`. |
| Jenis file | Dokumen: `mime_type` (`application/pdf` = PDF, lainnya dokumen). Media: `kind` (`audio`, `video`, `image`). Gambar media bukan materi belajar. |

## Desain

- Tabel baru `learning_materials` (migrasi `b7e2c4a9d1f3`, hanya menambah tabel): satu baris per dokumen atau file audio/video, `UNIQUE(document_id)` dan `UNIQUE(media_asset_id)`, FK `ON DELETE CASCADE`. Isinya hanya level yang dikonfirmasi user, progres (posisi), dan catatan. Soal, teks, transkrip, dan file tidak disalin.
- Registrasi idempotent: dipanggil saat upload selesai (`import_service._register`, `media_service._new_asset`) dan saat daftar dibuka (sinkronisasi), selalu `INSERT ... ON CONFLICT DO NOTHING`. Migrasi juga mendaftarkan file yang sudah ada.
- Level efektif = konfirmasi user, lalu level folder. Tidak pernah dari nama file. Tanpa keduanya = Unassigned.
- Status dihitung dari isi nyata: `ready` bila ada soal berkunci jawaban (view `quiz`), teks halaman hasil ekstraksi (`reader`), atau transkrip (`transcript`). Lainnya `processing`, `failed`, `needs_review`, `not_processed` dengan alasan. Hanya `ready` yang bisa dibuka.

## API

- `GET /api/v1/learning-materials?level=1..5|unassigned&category=&q=&status=` daftar + hitungan per level/kategori.
- `GET /api/v1/learning-materials/{id}` detail + isi workspace (halaman, bagian transkrip, kosakata, sesi aktif).
- `PATCH /api/v1/learning-materials/{id}` `{jlpt_level, notes, progress}`.
- `POST /api/v1/learning-materials/{id}/session` membuat atau melanjutkan sesi mode Learning berisi soal materi (mesin sesi Practice yang sama, `config.material_id`).

## UI

- Learning Center: subtitle dihapus, "Practice Mode" → "Learning Mode", Difficulty dihapus hanya di Learning Center (Exam Center tetap), ruangnya dipakai panel Learning Materials (filter level, kategori, pencarian, status, folder, tombol Start Learning).
- Learning Workspace `/practice/materials/[id]`: navigator, soal / halaman / bagian audio, Study Panel (Transcript, Translation, Explanation, Vocabulary), catatan, simpan progres, resume.
- Sidebar: item Question Bank disembunyikan. Route, API, data, dan komponen Question Bank tidak diubah.
