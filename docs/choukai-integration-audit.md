# Audit integrasi Choukai: Media Library → Worker → Question Bank → Practice Center

Fase 0 dari `MANABI_Choukai_Integration_Plan`. Status per 17 Des 2026, setelah PR #71 (backend Choukai) masuk main
dan PR #72 (UI Choukai + sesi tersimpan di database) menunggu merge.

## Yang sudah ada dan dipakai ulang

| Kebutuhan rencana | Yang sudah ada di repo | File |
|---|---|---|
| Upload satu audio utuh ke folder Media Library, simpan di S3 | `media_assets` (storage_key, folder_id, duration), `media_folders`, upload presigned ke S3/Garage | `backend/app/models/media.py`, `backend/app/api/v1/endpoints/uploads.py`, `media.py` |
| Putar audio privat dengan Range | `/api/media?id=` → redirect ke signed URL | `frontend/src/app/api/media/route.ts` |
| Job pemrosesan + antrean + status | `transcription_jobs` (queued → extracting → transcribing → segmenting → completed/failed, retry, satu job aktif per media) | `backend/app/models/transcription.py`, `services/transcription_service.py` |
| Worker transkripsi bertimestamp | faster-whisper, `save_result` idempoten | `backend/app/worker/*` |
| Transkrip bertimestamp | `transcripts`, `transcript_segments`, `transcript_topics` | `backend/app/models/transcription.py` |
| Deteksi Mondai/nomor soal, template, confidence, review | `choukai_templates/exams/sections/questions`, deteksi kontekstual, koreksi batas, publish | `backend/app/services/choukai_structure.py`, `choukai_service.py` (PR #71) |
| Learning Mode / Exam Mode, klip dari file master, batasan Exam di server | endpoint `/choukai/exams/{id}/learning` dan `/exam` | PR #71; UI di PR #72 |
| Attempt dan jawaban tersimpan, autosave, timer server | `choukai_attempts`, `choukai_responses` | PR #72 |
| Question Bank | `questions` (category `listening`, `audio_asset_id`, `folder_id`), `question_options` | `backend/app/models/content.py` |
| Practice Center | `exam_sessions`, `exam_session_questions`, `user_answers`; `/practice/availability`, `/practice/count`, `/practice/sessions` | `backend/app/services/practice_service.py`, `frontend/src/components/practice/practice-center.tsx` |

## Yang belum tersambung

1. **Deteksi tidak otomatis.** Setelah transkripsi selesai, user harus membuat materi Choukai manual. Belum ada langkah
   "transkripsi selesai → deteksi struktur" dan pilihan template saat upload.
2. **Choukai tidak masuk Question Bank.** Soal hasil deteksi hanya ada di `choukai_questions`. Tidak ada publish ke
   `questions` dengan folder tujuan, jadi Practice Center tidak pernah melihatnya. Ini penyebab utama
   "No questions match your selection" untuk Listening.
3. **`questions` tidak punya rentang audio.** Hanya `audio_asset_id`; session player memutar seluruh file. Perlu
   kolom `audio_start_ms`/`audio_end_ms` (nullable, tambahan) dan player yang berhenti di akhir rentang.
4. **Syarat eligible Practice Center.** Soal harus punya opsi dengan `is_correct`. Soal Choukai dari audio sering
   belum punya kunci; tanpa kunci terverifikasi soal tidak boleh dinilai, jadi tidak eligible. Perlu aturan jelas
   (mis. hanya kunci `verified`, atau Learning Mode boleh tanpa kunci).
5. **Start Practice.** `start()` tidak memakai `finally`; tombol bisa tetap sibuk bila navigasi tertahan, dan saat
   jumlah cocok 0 pesannya tidak menjelaskan bahwa materi Listening harus diproses dan dipublish dulu.
6. **Folder sumber vs folder Question Bank.** `questions.folder_id` menunjuk `media_folders` yang sama dengan folder
   Media Library. Belum ada relasi folder tujuan yang terpisah.
7. **Dua jalur attempt.** `choukai_attempts` (ujian utuh per Mondai) terpisah dari `exam_sessions` (latihan campuran).
   Usulan: tetap dua jalur dengan peran berbeda, atau Practice Center Listening membuka materi Choukai yang sudah
   dipublish. Perlu keputusan produk.

## Rencana perubahan minimal (urut, PR kecil)

- **A. Data:** kolom tambahan `questions.audio_start_ms`, `audio_end_ms`, `choukai_question_id` (nullable, unik),
  `choukai_exams.question_bank_folder_id`. Hanya `ADD COLUMN`, bisa di-downgrade.
- **B/C/D. Otomatisasi:** opsi template saat meminta transkripsi; ketika job selesai, deteksi struktur dijalankan
  otomatis (idempoten per media + template), hasilnya `needs_review` atau `ready`.
- **E. Review:** sudah ada (halaman tinjauan materi); tambah validasi overlap dan batas durasi file.
- **F. Publish ke Question Bank:** `POST /choukai/exams/{id}/publish` menerima folder tujuan dan membuat/memperbarui
  satu baris `questions` per soal (idempoten lewat `choukai_question_id`), kategori Listening, level, rentang audio,
  opsi A–D, kunci hanya bila `verified`.
- **G. Practice Center:** availability Listening menyebut alasan bila 0 (belum ada materi dipublish / belum ada
  kunci), `start()` dengan `try/catch/finally`, tautan ke Choukai.
- **H. Session player:** putar rentang `audio_start_ms`–`audio_end_ms` dari file master, berhenti di akhir.
- **I. E2E:** uji dengan audio asli JLPT N1 2015 setelah deploy.

## Risiko dan rollback

- Semua migrasi hanya menambah tabel/kolom; downgrade menghapus kolom baru saja. Backup `pg_dump` sebelum deploy
  tetap disarankan (deploy otomatis lewat `deploy/manabi-deploy.sh` sudah punya rollback image).
- Publish membuat baris `questions` baru; unpublish menandai soal tersebut terhapus (soft delete), tidak menghapus
  audio atau materi.
- Deteksi otomatis dapat salah pada audio nyata; karena itu tidak pernah publish otomatis.
