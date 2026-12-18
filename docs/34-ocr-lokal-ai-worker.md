# 34. OCR lokal di AI Worker VPS dan kategori opsional Content Studio

Status: diimplementasikan Desember 2026. Spesifikasi sumber: paket `MANABI_Local_AI_Worker_Upgrade`
(master prompt + acceptance checklist) dan ketentuan tambahan "server-side OCR dan extraction".

## Masalah yang diperbaiki

1. PDF scan (mis. `10-7.pdf`, N1.10.7) gagal diproses dengan pesan
   "Dokumen ini berupa gambar/scan. OCR membutuhkan AI. Aktifkan AI dulu." dan hasil 0 soal.
   Penyebab: mode tanpa AI melewati semua halaman scan (`import_service.start_job`, `grammar_import_service.start`).
2. Form Content Studio mewajibkan minimal satu kategori (frontend + validator `StudioPatch`), dan wizard import
   mencentang kelima kategori secara default.

## Arsitektur (semua di VPS Awan)

```
Admin (browser) -> Content Studio -> FastAPI backend (validasi, PostgreSQL: job + unit per halaman)
   |  halaman teks: diproses backend di latar belakang (BackgroundTasks, lease per job)
   |  halaman scan/gambar:
   +-> POST worker-api /v1/documents {job_id, run}  -> Redis/Celery antrean "transcription" (yang sudah ada)
         -> worker (container AI Worker yang sama dengan Whisper, --pool=solo)
              1. POST /api/v1/internal/documents/{id}/start  -> URL GET bertanda tangan S3 Garage + daftar halaman
              2. unduh ke /tmp/manabi-worker (dibersihkan di finally)
              3. per halaman: pdfium render 300 DPI -> Tesseract jpn+eng (TSV, confidence per kata)
              4. POST /internal/documents/{id}/page  (teks, confidence, engine)  -> backend menyimpan teks unit,
                 menormalkan spasi OCR, menjalankan detektor soal berbasis pola, menyimpan kandidat soal
         -> job selesai = awaiting_review, admin meninjau di Content Studio / Document Import
```

- Tidak ada API AI eksternal dan tidak ada token. AI eksternal hanya bila admin mencentang opsi
  "Use external AI" (mati secara default) dan server punya provider AI.
- Browser hanya membaca status (polling detail). Admin boleh menutup halaman setelah Start processing:
  `content_studio.get_item` dan `imports.step` juga menjalankan pemulihan (kirim ulang ke worker bila belum
  terkirim atau worker diam > 30 menit, lanjutkan unit teks yang berhenti).
- Tanpa `AI_WORKER_URL` (development/test) OCR yang sama dijalankan backend sendiri (semaphore
  `OCR_MAX_CONCURRENCY`, timeout `OCR_PAGE_TIMEOUT_SECONDS`).

## Idempotensi dan integritas

- Dedupe di Redis per `(job_id, run)`. Callback dari run lama ditolak 409. Hasil halaman yang sudah masuk
  tidak diproses dua kali (`ocr_done`). Update unit memakai lease yang sama dengan `step()`.
- Provenance per unit (`extraction_jobs.pages`): nomor halaman, `method=local_ocr`, `ocr_confidence`,
  `ocr_engine` (mis. `tesseract-5.3.0 jpn+eng`). `extraction_jobs.ocr_engine` = `ai-worker:<engine>`.
  `raw_text` menyimpan teks OCR untuk audit. Halaman dengan confidence < 80% atau tanpa teks diberi peringatan.
- Halaman gagal ditandai `failed` dengan alasan (tidak diam-diam dianggap sukses). Engine/paket bahasa hilang =
  job gagal dengan pesan instalasi (kode `ocr_unavailable`), bukan "aktifkan AI".

## Kategori

`target_categories=[]` sekarang sah: `category_mode="auto"`, kelima kategori dideteksi, publish gate tidak
menganggapnya error. Pilihan satu/sebagian/semua = `selected`. Soal di luar pilihan tetap ditandai
`out_of_scope` (peringatan), tidak dibuang. `category_mode` ikut disimpan di meta job.

## File yang berubah

- Backend: `app/services/local_ocr.py` (baru), `app/services/ocr_dispatch.py` (baru),
  `app/api/v1/endpoints/documents_internal.py` (baru), `import_service.py`, `grammar_import_service.py`,
  `content_studio_service.py`, `schemas/content_studio.py`, `schemas/imports.py`, `choukai_pdf.py` (param bahasa),
  `core/config.py`, endpoint `imports.py`, `grammar.py`, `content_studio.py`, `router.py`.
- Worker: `Dockerfile.worker` (+`tesseract-ocr tesseract-ocr-jpn`, build gagal bila `jpn` tidak ada),
  `worker/remote/tasks.py` (`manabi.ocr_document`), `worker/remote/api.py` (`POST /v1/documents`),
  `worker/remote/client.py`, `worker/remote/settings.py`.
- Frontend: Content Studio (kategori opsional + helper text, catatan OCR lokal, opsi AI eksternal opt-in,
  tanpa runner langkah di browser), skema Zod, locale en/id/ja.
- CI: memasang Tesseract jpn agar test OCR nyata ikut berjalan.

## Konfigurasi (opsional, default sudah aman)

Backend: `OCR_LANGUAGES` (default `jpn+eng`), `OCR_PAGE_TIMEOUT_SECONDS` (120), `OCR_MAX_CONCURRENCY` (2).
Worker: `OCR_TESSERACT_CMD`, `OCR_LANGUAGES`, `OCR_PAGE_TIMEOUT_SECONDS` (120), `OCR_MAX_PAGES` (200),
`OCR_JOB_TIMEOUT_SECONDS` (7200). Tidak ada secret baru; worker memakai token callback yang sudah ada.

## Dampak resource

Paket Tesseract + data jpn sekitar 60 MB di image worker (data bahasa ada di image, tidak diunduh per job).
OCR satu halaman A4 300 DPI di CPU sekitar 1 sampai 5 detik dan RAM puncak < 300 MB, jauh di bawah batas
container worker. Worker memakai satu proses (`--pool=solo`), jadi OCR dan transkripsi antre bergantian:
dokumen scan bisa menunggu bila worker sedang mentranskripsi audio panjang.

## Batasan

- Tesseract kurang akurat untuk teks vertikal, furigana kecil, dan scan miring/buram. Hasil selalu masuk review.
- Detektor soal tanpa AI mengenali pola umum (nomor soal, pilihan 1-4/①-④, 正解, daftar 解答). Tata letak yang
  tidak umum bisa menghasilkan sedikit atau 0 soal walaupun teks halaman sudah terbaca.
- PaddleOCR tidak dipakai: lebih berat (RAM/disk) untuk VPS 4 vCPU/8 GB dan butuh model unduhan terpisah.

## Rollback

`manabi-deploy.sh rollback` mengembalikan image commit sebelumnya. Tidak ada migrasi database dan tidak ada
perubahan volume/bucket, jadi rollback tidak menyentuh data. Job OCR yang sedang berjalan saat rollback
tetap aman: unitnya tetap pending dan bisa diproses ulang.
