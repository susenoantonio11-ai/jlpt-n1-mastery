# 41. Satu Question Bank: question bank lama digabung ke Resources Studio

Tanggal: 2026-12-19

## Masalah

Soal hasil ekstraksi yang direview lalu di-Save (Approve di halaman review import) masuk ke question bank lama:
tautan "Lihat soal tersimpan" dan "Buka di Question Bank" membuka `/questions`, dan tidak ada record di Question
Bank baru (Resources Studio > Question Bank, admin). Di produksi, `question_bank_records` berisi 0 baris
sementara tabel `questions` berisi 315 soal.

## Inspeksi: alur yang menyentuh question bank lama

| Alur | Sebelum | Sesudah |
| --- | --- | --- |
| Review ekstraksi > Approve/Save (`POST /imports/candidates/approve`) | membuat soal, tautan ke `/questions` | soal + record material Question Bank (`record_ids` di respons), tautan ke Question Bank |
| Content Studio Save / Publish | membuat record bila belum ada | sama; bila record sudah dibuat saat Approve, Save menjadikan isi saat ini versi tersimpan (tanpa revisi palsu) |
| Sinkronisasi Choukai (`_sync_to_bank`) | soal masuk `questions` saja | soal + record material audio |
| Soal manual (`POST /questions`, `/media/chokai`) | daftar `/questions` | record koleksi "Manual questions · nama" |
| Halaman `/questions` (daftar, folder, bank-summary UI) | halaman tersembunyi tanpa menu | dihapus, dialihkan (admin ke Question Bank, learner ke Learning Center) |
| Detail/edit soal `/questions/[id]` | satu halaman untuk semua | admin: `/resources/question-bank/questions/[id]` (+ `/edit`, `/new`); learner: `/practice/questions/[id]` baca-saja |
| Review sesi latihan, mock exam, workspace materi, analitik, kartu, kosakata, koleksi | tautan `/questions/[id]` | tautan `/practice/questions/[id]` |
| Bookmark | ditandai dari detail soal, dilihat di daftar lama | tetap ditandai dari tampilan soal learner; dilatih lewat Learning Center mode bookmark |
| Level folder (dipakai Mock Exam) | hanya bisa diatur di folder question bank lama | diatur di File Manager Content Studio (dialog folder) |

Tabel `questions` TIDAK dihapus: ia adalah penyimpanan butir soal yang juga dipakai Question Bank baru (record
menautkan materi, materi menautkan file sumber, soal menunjuk file sumber), sesi ujian (`exam_session_questions`
memakai `ON DELETE RESTRICT`), jawaban, bookmark, kartu, dan catatan. Yang dihapus adalah question bank lama
sebagai tempat kerja (menu, route, daftar, folder, kode UI).

## Model data

Migrasi Alembic `c9e1a3b5d7f2` (hanya menambah):

- `question_bank_records.kind`: `material` (satu per materi Content Studio) atau `collection`.
- Kolom koleksi: `collection_key` (UNIQUE, idempotent), `title`, `jlpt_level`, `owner_id`; `material_id` nullable
  untuk koleksi (CHECK `qb_record_kind_source`).
- `question_bank_record_questions(question_id PK, record_id, origin)`: anggota koleksi, satu soal satu koleksi.

Aturan penempatan (`question_bank_service.attach_question`):

1. Soal dari dokumen yang masih ada -> record material dokumen itu (file paket -> materi induk). Baris materi
   draft dibuat bila belum ada. Tidak ada yang diterbitkan.
2. Soal dari audio (tanpa dokumen) -> record material audio.
3. Lainnya -> koleksi: `document:<id>` (file sumber sudah dihapus), `media:<id>`, `system:sample` (soal sistem /
   seed), `manual:<owner_id>`.

Koleksi bisa diganti nama, level, folder, tetapi tidak bisa ditransfer ke Learning Material / Media Library
(tidak terikat file). `GET /question-bank/records` kini juga mengembalikan `summary.unlinked_questions`.
API baru: `GET /question-bank/records/{id}/questions`, `GET /question-bank/questions/{id}/record`, filter
`document_id` di daftar record.

## Migrasi data lama

```
docker exec manabi-backend-prod python -m scripts.migrate_legacy_question_bank                     # dry-run
docker exec manabi-backend-prod python -m scripts.migrate_legacy_question_bank --apply --export /tmp/qb-export.json
docker exec manabi-backend-prod python -m scripts.migrate_legacy_question_bank --rollback --apply   # batalkan
```

- Dry-run menjalankan semua langkah lalu rollback, sehingga angkanya sama dengan apply.
- `--export` menulis id + metadata semua soal (tanpa teks soal) sebelum perubahan, plus manifest id yang dibuat.
- Idempotent: menjalankan ulang menghasilkan 0 perubahan.
- Tidak mengubah/menghapus soal, opsi, pembahasan, jawaban, sesi, bookmark, kartu, catatan.
- Rollback menghapus hanya tautan, record, dan baris materi draft yang dibuat migrasi (provenance
  `legacy_question_bank`). Lakukan pg_dump sebelum apply.

Tes: `backend/tests/test_question_bank_unified.py`.
