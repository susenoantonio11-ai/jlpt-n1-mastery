# Laporan Phase 3: Document Import, OCR, Strukturisasi AI, Review Manusia

Tanggal: 12 Desember 2026

## Alur

1. User upload file (drag and drop, banyak file sekaligus) di `/import`.
2. User menekan **Proses**, mencentang konfirmasi hak pakai materi, memilih metode (AI atau pola teks), dan menyetujui pengiriman data ke AI bila memakai AI.
3. Browser menjalankan proses langkah demi langkah (`POST /imports/jobs/{id}/step`). Setiap langkah memproses halaman/potongan teks sebanyak mungkin dalam 150 detik lalu menyimpan hasil. Bila tab ditutup, proses berhenti dan bisa dilanjutkan.
4. Hasil muncul di layar review `/import/jobs/{id}`. Soal baru masuk Question Bank setelah user menekan **Simpan**.

## Fitur yang selesai

| Fitur | Status | Catatan |
|---|---|---|
| Upload PDF, DOCX, PPTX, TXT, JPG, PNG | Berfungsi | Tipe dicek dari isi file (magic bytes), bukan hanya ekstensi. Maks 25 MB, 60 halaman |
| Upload DOC (Word 97-2003) | Terbatas | Hanya ekstraksi teks heuristik. Disarankan simpan ulang sebagai DOCX |
| Upload file besar di Vercel | Berfungsi setelah Blob terhubung | Browser upload langsung ke Vercel Blob (private), melewati batas 4,5 MB Vercel Function |
| Deteksi duplikat file | Berfungsi | SHA-256 per user |
| Preview, hapus dokumen, riwayat import | Berfungsi | Hapus dokumen tidak menghapus soal yang sudah disimpan |
| Ekstraksi teks PDF/DOCX/PPTX/TXT | Berfungsi | Nomor halaman/slide dipertahankan |
| OCR scan dan foto | Butuh API key Gemini | Halaman PDF tanpa teks dan gambar dikirim ke model vision. Tanpa key, halaman ini dilewati dengan pesan jelas |
| Deteksi dan strukturisasi soal dengan AI | Butuh API key Gemini | Output divalidasi skema JSON (Pydantic). JSON tidak valid diulang sekali |
| Deteksi tanpa AI (detektor pola) | Berfungsi | Untuk dokumen berteks dengan penomoran rapi: 問題N, nomor soal, pilihan 1-4 / ①-④ / （1）, 正解, daftar 【解答】 |
| Kunci jawaban dari dokumen | Berfungsi | Inline (正解：2) atau daftar kunci di akhir dokumen, dicocokkan per nomor + bagian. Bila nomor ambigu, tidak dipasang |
| Kunci tidak ada di dokumen | Berfungsi | Ditandai **AI Suggested Answer (Requires Verification)**. Disimpan sebagai `ai_suggested` + `needs_review` kecuali user mengonfirmasi |
| Layar review | Berfungsi | Edit semua field, indikator keyakinan, sorotan bagian OCR yang kurang yakin, teks asli, peringatan duplikat soal, simpan/tolak per soal dan massal, tag massal |
| Batas pemakaian AI (429) | Berfungsi | Proses menunggu lalu lanjut otomatis. Free tier Gemini punya batas permintaan per menit dan per hari |

## Aturan data

- Asal kunci jawaban saat disimpan: `source_document` bila tertulis di dokumen dengan bukti, `user_verified` bila user memilih/menegaskan sendiri, `ai_suggested` bila tebakan AI, `unknown` bila kosong. Hanya dua yang pertama berstatus `verified`.
- Hasil deteksi asli (`extracted_questions.detected`) dan hasil edit user (`edited`) disimpan terpisah.
- Prompt AI memperlakukan isi dokumen sebagai data (bukan instruksi) untuk menahan prompt injection dari dokumen.

## Perubahan database

Migrasi `a1b2c3d4e5f6`: `documents.storage_backend`, `extraction_jobs.engine`, `extraction_jobs.cursor`, `extraction_jobs.meta`.

## Test

- Backend: 12 test baru (`tests/test_imports.py`) dengan provider AI tiruan dan storage lokal. Total 61 lulus.
- E2E (`e2e/phase3.mjs`): upload TXT, dialog persetujuan, proses, 3 kandidat, kunci dari daftar 【解答】, tanda AI Suggested, edit + konfirmasi kunci, simpan satu, simpan massal dengan tag, job selesai, buka soal di Question Bank. Tanpa error console.
- Uji manual pembaca PDF berteks dan PPTX.

## Yang belum diuji

- **Panggilan Gemini sungguhan belum pernah dijalankan** karena belum ada API key. Kode mengikuti dokumentasi REST `generateContent` dengan `responseJsonSchema`. Uji pertama dilakukan setelah key dipasang.
- Upload lewat Vercel Blob hanya bisa diuji di Vercel (token tidak tersedia lokal).

## Keterbatasan

- Kualitas OCR tulisan tangan dan scan miring bergantung pada model. Bagian yang kurang yakin disorot, user tetap wajib memeriksa.
- Free tier Gemini: data dapat dipakai Google untuk meningkatkan produknya. Jangan upload dokumen berisi data pribadi. Batas kuota harian membuat dokumen panjang bisa perlu beberapa sesi.
- Soal listening (聴解) tanpa audio hanya tersimpan teksnya.
- Detektor pola tanpa AI tidak bisa menyusun bacaan panjang (読解) yang tata letaknya kompleks.

## Langkah konfigurasi produksi

1. Vercel Blob store `jlpt-n1-uploads` (private, sin1) sudah dibuat dan terhubung ke project frontend. Hubungkan juga ke project `jlpt-n1-api`: Vercel Dashboard > Storage > jlpt-n1-uploads > Projects > Connect Project > jlpt-n1-api.
2. Setelah PR ini di-merge: buat API key di Google AI Studio, tambahkan `GEMINI_API_KEY` (Sensitive, Production) di project `jlpt-n1-api`, ubah `AI_PROVIDER` dari `none` menjadi `gemini`, lalu Redeploy. Jangan ubah `AI_PROVIDER` sebelum merge karena kode lama belum mengenal nilai itu.
