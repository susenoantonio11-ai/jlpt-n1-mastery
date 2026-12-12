# Laporan Phase 4: AI Learning Engine

Tanggal: 12 Desember 2026

## Fitur yang selesai

| Fitur | Status | Catatan |
|---|---|---|
| Furigana otomatis | Berfungsi tanpa AI | Analisis morfologi SudachiPy (kamus small) untuk instruksi, bacaan, teks soal, dan semua pilihan. Okurigana dipisah sehingga ruby tepat di atas kanji. Dibuat saat soal pertama kali dibuka, tombol Furigana menyembunyikan/menampilkan |
| Penjelasan AI per soal | Butuh API key | Terjemahan, analisis kalimat, pembahasan tiap pilihan, kosakata, grammar, strategi ujian |
| Cek kunci jawaban oleh AI | Butuh API key | AI setuju, tidak setuju (konflik ditampilkan), atau saran bila soal belum punya kunci. Kunci soal tidak pernah diubah AI |
| AI Assistant di Manual Builder | Butuh API key | Saran kategori, tipe, kesulitan, bacaan, terjemahan, penjelasan, pola grammar, dan catatan kualitas soal. Diterapkan per field dengan tombol Terapkan |
| AI Tutor | Butuh API key | Chat dengan riwayat tersimpan, bisa membahas soal tertentu (tombol Tanya AI Tutor di detail soal) |
| Grammar Library | Berfungsi | Cari pola, filter level, detail (bentuk sambung, nuansa, contoh, pola terkait), tautan ke soal latihan |
| Penautan grammar otomatis | Butuh API key | Pola grammar dari AI yang namanya cocok dengan Grammar Library ditautkan ke soal milik user |
| Batas pemakaian AI | Berfungsi | 150 permintaan per user per 24 jam (`AI_DAILY_LIMIT_PER_USER`) untuk menjaga kuota free tier |

## Aturan data

- Semua konten AI disimpan dengan `origin=ai_generated` dan status `needs_review`, plus nama model dan versi prompt.
- AI tidak menimpa terjemahan atau penjelasan yang ditulis user atau berasal dari dokumen sumber.
- Saran AI Assistant yang diterapkan ke form dan disimpan tanpa diedit tetap tercatat sebagai `ai_generated` (bacaan dari analisis morfologi sebagai `analyzer`). Begitu user mengubah teksnya, asalnya menjadi `user`.
- Saat teks soal atau pilihan diubah, furigana analisis dihapus (dibuat ulang otomatis) dan penjelasan AI ditandai usang.

## Perubahan database

Tidak ada migrasi. Memakai tabel `question_explanations` (furigana analisis disimpan dengan `language=ja`), `ai_conversations`, `ai_messages`, `audit_logs` (penghitung pemakaian AI).

## Test

- Backend: 10 test baru (`tests/test_ai.py`), total 71 lulus.
- E2E (`e2e/phase4.mjs`): AI Assistant, terapkan saran, furigana tampil, penjelasan AI, AI Tutor dari soal, Grammar Library. E2E Phase 2 dan 3 dijalankan ulang dan lulus.

## Yang belum diuji

- Semua fitur AI diuji dengan provider tiruan. Kualitas jawaban Gemini sungguhan baru bisa dinilai setelah API key dipasang.

## Keterbatasan

- Bacaan dari analisis morfologi bisa keliru untuk kata dengan banyak bacaan (mis. 生, 上手) dan nama orang. Ditandai "analisis morfologi otomatis".
- Grammar Library baru berisi 12 pola contoh. Pola baru dari AI tidak otomatis ditambahkan ke library (supaya library tidak terisi konten AI yang belum diverifikasi).
- Ukuran paket backend naik sekitar 110 MB karena kamus Sudachi. Masih di bawah batas Vercel.
