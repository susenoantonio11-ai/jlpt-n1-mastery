# 32. Resources Studio: Content Studio (admin) dan Media Library

Status: diimplementasikan Desember 2026. Spesifikasi sumber: paket "MANABI Resources Studio" (prompt utama, mockup,
diagram, checklist QA).

## Struktur menu

Resources Studio berisi tepat dua item:

| Item | Route | Akses |
|---|---|---|
| Content Studio | `/resources/content-studio`, `/resources/content-studio/[id]` | admin saja (menu disembunyikan untuk learner, URL langsung menampilkan 403) |
| Media Library | `/media` (alias `/resources/media-library`) | semua user, aksi sesuai izin |

Document Import tidak lagi menjadi menu sendiri. Route lama `/import`, `/import/jobs/[id]`, `/grammar/import`,
`/media/chokai` tetap ada dan dipakai dari dalam Content Studio, tetapi kini khusus admin. Question Bank tetap
tersembunyi dari sidebar, route dan datanya utuh.

## Arsitektur logis

```
Content Studio (admin) -> worker/job yang sudah ada (extraction_jobs, transcription_jobs)
  -> S3 (Garage, file asli) + PostgreSQL (metadata, status, relasi)
  -> Media Library (documents, media_assets)
  -> Learning Materials (learning_materials + learning_material_assets)
  -> Learning Center (hanya materi published + materi milik sendiri)
```

Tidak ada storage, bucket, queue, atau sistem role baru. Role memakai kolom `users.role` (learner/admin) yang sudah ada.

## Pemetaan konsep ke schema

| Konsep paket | Implementasi |
|---|---|
| media_assets, media_folders | tabel yang sudah ada |
| import_jobs | `extraction_jobs` (dokumen) dan `transcription_jobs` (audio/video) yang sudah ada |
| learning_materials | tabel yang sudah ada, ditambah kolom `publish_status`, `title`, `description`, `category`, `language`, `source_note`, `published_at`, `published_by` |
| learning_material_assets | tabel baru: file tambahan paket dengan `role` (primary_audio, question_document, answer_key, transcript, reference, video_source) |
| learning_questions, question_choices, answer_keys | `questions`, `question_options` yang sudah ada |
| question_audio_segments | `questions.audio_start_ms/audio_end_ms` (virtual segment) yang sudah ada |
| learning_transcripts | `transcripts`, `transcript_segments`, `transcript_topics` yang sudah ada |
| learning_sessions | `exam_sessions` (mode Learning) + tabel baru `learning_material_user_states` untuk progres user pada materi milik admin |

Migrasi `948c9f9b4050` hanya menambah kolom dan tabel. Semua materi lama menjadi `draft`, jadi tidak ada konten yang
tiba-tiba terlihat user lain. Rollback: `alembic downgrade b7e2c4a9d1f3` (menghapus kolom/tabel baru saja).

## Lifecycle

`UPLOADED -> PROCESSING -> NEEDS_REVIEW -> READY_TO_PUBLISH -> PUBLISHED`, plus `FAILED`, `UNPUBLISHED`, `ARCHIVED`.

- Tahap dihitung dari data nyata: job aktif/gagal, kandidat soal yang belum ditinjau, soal berkunci, teks halaman,
  transkrip, dan `publish_status`.
- Upload dan worker tidak pernah menerbitkan. `publish_status` hanya berubah lewat endpoint admin.
- Publish gate (wajib): ada konten yang bisa dipelajari, tidak ada job berjalan, tidak ada kandidat soal menunggu review.
  Peringatan (tidak menahan): job gagal, soal tanpa kunci terverifikasi, judul/kategori/level kosong.
- Level JLPT kosong ditampilkan Unassigned, tidak pernah ditebak dari nama file.

## API (semua di `/api/v1/content-studio`, dependency `AdminUser`)

| Method | Path | Fungsi |
|---|---|---|
| GET | `/items?stage&file_type&category&level&q` | antrean + ringkasan per tahap |
| GET | `/items/{id}` | detail, file paket, job, checklist publish gate |
| PATCH | `/items/{id}` | metadata (judul, deskripsi, kategori, level, bahasa, sumber) |
| POST | `/items/{id}/publish` | publish (422 `publish_gate` bila checklist wajib gagal, idempotent) |
| POST | `/items/{id}/unpublish`, `/archive`, `/restore` | status terbit |
| POST | `/items/{id}/retry` | ulang transkripsi yang gagal (idempotent, tidak menggandakan job) |
| GET | `/items/{id}/file-options` | file milik admin yang bisa dilampirkan |
| POST / DELETE | `/items/{id}/files`, `/items/{id}/files/{link_id}` | lampirkan / lepas file paket (idempotent) |
| GET | `/by-file/{document|media}/{file_id}` | wizard import: materi untuk file yang baru diupload |

Endpoint lama yang kini admin-only (403 `admin_required` untuk learner): upload dan registrasi dokumen/media,
`/uploads/presign`, proses/step/cancel job import, review dan approve/reject kandidat, transkripsi
(create/retry/cancel/edit topik dan segmen), import grammar, pembuatan dan publish Choukai Studio, ubah/hapus file media.

Endpoint baca yang authorization-aware:
- `GET /media/published`: katalog file materi published (tanpa path storage).
- `GET /media/assets/{id}/locate` dan `/imports/documents/{id}/file`: pemilik, atau file bagian materi published.
- Learning Center (`/learning-materials`): milik sendiri (kecuali archived) + materi published (baca-saja, `owned=false`).
- Soal dari sumber materi published ikut terlihat (`visible_clause`), mengubah soal tetap hanya untuk pemilik.
- Menghapus file yang dipakai materi published ditolak 409 `file_in_use`.

Semua aksi admin dicatat di `audit_logs` (`content.metadata_updated`, `content.published`, `content.unpublished`,
`content.archived`, `content.restored`, `content.file_attached`, `content.file_detached`, `content.retry`).

## Mengatur admin

Tidak ada endpoint untuk menaikkan role (tidak ada self-promotion). Operator menjalankan di server:

```
docker exec manabi-backend-prod python -m scripts.set_role --list
docker exec manabi-backend-prod python -m scripts.set_role EMAIL admin
```

Script menolak mencabut admin terakhir dan mencatat perubahan di `audit_logs`.

## Test

`backend/tests/test_content_studio.py`: learner 403 di semua endpoint admin, siklus + publish gate, visibilitas
learner sebelum/sesudah publish/unpublish, progres learner terpisah, paket multi-file idempotent, retry transkripsi
idempotent, akses file berizin, dependensi hapus, scope per admin (anti-IDOR). Test pipeline lama memakai akun admin.

## Batasan yang diketahui

- Content Studio hanya menampilkan konten milik admin yang sedang login (belum ada kolaborasi antar-admin).
- Ekstraksi dokumen masih dijalankan dari halaman review Document Import (langkah demi langkah), Content Studio
  menautkan ke sana. Retry otomatis dari Content Studio hanya untuk transkripsi.
- Ujian Choukai Studio milik admin belum ikut terbit ke learner lewat Content Studio. Soal Choukai yang sudah dipublish
  ke Question Bank ikut terlihat bila audionya diterbitkan sebagai materi.
