# 40. Bacaan bersama 読解 (Shared Passage) dan review multi-soal

Satu bacaan 読解 disimpan **satu kali** sebagai record `reading_passages`. Semua soal yang merujuknya ditautkan lewat
`passage_id` (kandidat import di `extracted_questions`, soal tersimpan di `questions`). Jumlah soal per bacaan dinamis
(1..N), tidak dikunci 3 atau 4.

## Masalah sebelumnya

- Screening (docs/35) sudah mendeteksi bacaan sekali per job, tetapi teksnya disimpan di `extraction_jobs.meta` dan
  **disalin ke `questions.passage_ja` setiap soal** saat disimpan. Edit bacaan harus diulang per soal.
- Mode "Proses dengan AI" menaruh salinan bacaan di setiap kandidat (`detected.passage_ja`).
- Bacaan panjang N1 yang terpotong pergantian halaman menjadi dua blok. Blok pertama (tanpa soal) dibuang, jadi soal
  hanya tertaut ke potongan kedua (teks bacaan tidak lengkap).

## Model data

```
SourceDocument (documents)
  └── ReadingPassage (reading_passages)        1 record per bacaan nyata
        ├── extracted_questions.passage_id      kandidat, question_order 1..N
        └── questions.passage_id                soal tersimpan, question_order, source_question_number
```

| Kolom `reading_passages` | Isi |
|---|---|
| `job_id`, `source_document_id`, `passage_key` | provenance job + dokumen, id screening (P9, A1, P9-S3) |
| `passage_text`, `title` | teks bacaan (sekali), judul opsional |
| `page_start`, `page_end`, `source_refs` | halaman + potongan sumber `[{unit, line, page}]` |
| `jlpt_level`, `section`, `role` | level, reading/grammar, reading / text_grammar / possible_reading |
| `review_status`, `review_flags` | needs_review / reviewed + alasan Needs Review |
| `text_edited`, `origin`, `deleted_at` | dikunci dari screening ulang, asal record, soft delete saat merge |

Migrasi `b7d2e4f6a8c1` hanya menambah tabel + kolom nullable. `questions.passage_ja` lama tidak diubah (snapshot).
Pembaca soal memakai `Question.effective_passage_ja`: teks bacaan bersama bila tertaut, selain itu `passage_ja`.

## Ekstraksi dan grouping

1. Job ekstraksi yang sudah ada (OCR lokal di AI Worker atau AI) tetap sama. Tidak ada worker, antrean, bucket, atau
   pipeline OCR baru.
2. Screening pass 2 (`jlpt_screening`, versi v2): blok bacaan lanjutan **tanpa soal, 大問, instruksi, atau heading di
   antaranya** disatukan ke bacaan yang sama (lintas halaman). Provenance setiap potongan disimpan.
3. `reading_passages.sync_from_screening` upsert satu record per bacaan (unik per `job_id + passage_key`) dan menautkan
   kandidat. Idempotent: teks yang diedit admin, tautan admin, dan kandidat yang sudah disimpan/ditolak tidak diubah.
4. Kandidat AI: salinan bacaan identik (kemiripan >= 0,97, halaman berdekatan) digabung menjadi satu record. Mirip tapi
   tidak identik (0,85 sampai 0,97) dipisah dan ditandai `possible_duplicate_passage`.

Alasan Needs Review: `passage_boundary_uncertain`, `question_grouping_uncertain`, `passage_text_incomplete`,
`possible_duplicate_passage`, `question_without_passage` (flag per soal), `reading_section_conflict`.

## Content Studio (review import)

- Satu kartu per bacaan: urutan, halaman, level, jumlah soal, status review, flag, sumber.
- Teks bacaan tampil sekali. Edit bacaan berlaku ke semua soal. Edit soal (kartu soal yang sudah ada) hanya ke soal itu.
- Per soal: naik/turun, pindah ke bacaan lain, lepas dari bacaan, pisahkan mulai soal ini (dialog konfirmasi, posisi
  potong teks opsional). Per bacaan: gabung dengan bacaan berikutnya (dialog konfirmasi).
- **Publish guard**: soal yang tertaut bacaan hanya bisa disimpan ke Question Bank setelah bacaannya ditandai
  "sudah direview". Bacaan terhapus atau dari job lain juga memblokir. Gate Content Studio `shared_passages`
  memblokir publish bila soal tersimpan memakai bacaan yang belum direview.

## API (admin saja, `AdminUser`)

| Method | Path | Fungsi |
|---|---|---|
| GET | `/imports/jobs/{job_id}/passages?page=&size=` | daftar bacaan (bukan per soal), 2 query tanpa N+1 |
| GET | `/imports/passages/{id}` | bacaan sekali + soal berurutan |
| PATCH | `/imports/passages/{id}` | `text`, `title`, `review_status`, `clear_flags` |
| POST | `/imports/passages/{id}/link` / `unlink` / `reorder` | `{candidate_ids}` |
| POST | `/imports/passages/{id}/split` | `{candidate_ids, split_at?, confirm: true}` |
| POST | `/imports/passages/merge` | `{passage_ids, confirm: true}` |

Semua perubahan dicatat di `audit_logs` (`passage.updated|linked|unlinked|reordered|split|merged`). Link hanya boleh
antara kandidat dan bacaan dari job yang sama.

## Data lama

```
docker exec manabi-backend-prod python -m scripts.link_shared_passages              # dry-run (default)
docker exec manabi-backend-prod python -m scripts.link_shared_passages --details    # + kode soal per kelompok
docker exec manabi-backend-prod python -m scripts.link_shared_passages --apply
docker exec manabi-backend-prod python -m scripts.link_shared_passages --rollback --apply
```

- Job import lama di-screening ulang supaya bacaan masuk tabel (kandidat pending saja yang ditautkan ulang).
- Soal tersimpan dengan teks bacaan **identik** di dokumen yang sama dan halaman berdekatan digabung ke satu bacaan
  (`legacy_backfill`). Teks mirip tapi tidak identik hanya dilaporkan (`ambiguous`), tidak ditautkan.
- Tidak ada data yang dihapus. Rollback melepas tautan backfill, `passage_ja` lama kembali dipakai.

## Rollback skema

`alembic downgrade a1f3c5e7b9d2` menghapus tabel dan kolom baru. Soal kembali memakai `passage_ja`. Soal yang disimpan
setelah fitur ini (tanpa salinan `passage_ja`) akan kehilangan teks bacaan, jadi jalankan dulu backfill terbalik bila
perlu: salin `reading_passages.passage_text` ke `questions.passage_ja` untuk soal yang tertaut.

## Test

`backend/tests/test_shared_passages.py`: 2/3/4/5/7 soal, bacaan lintas halaman, dua bacaan dalam satu dokumen,
duplikat OCR, soal tanpa bacaan, halaman gagal, alur review + publish guard + gate, edit bacaan vs edit soal,
reorder/split/merge/link/unlink + audit, screening ulang idempotent, tautan lintas job ditolak, admin-only,
salinan AI, backfill dry-run/apply/idempotent/rollback.
