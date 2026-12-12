# Laporan: Grammar Library per level N5-N1 + import dokumen grammar

## Fitur
- **Level navigation**: tab All Levels, N5, N4, N3, N2, N1. Tiap tab menampilkan total pola, jumlah dikuasai, progres (dikuasai / total), dan jumlah pola baru 7 hari (hanya pola milik user).
- **Daftar + panel detail** sesuai mockup: daftar dengan pencarian dan bintang favorit di kiri, panel detail di kanan (badge level, Simpan ke Favorit, status belajar, pola besar + hiragana + romaji, kartu Arti Indonesia dan Meaning English, tab Penjelasan Lengkap / Contoh Kalimat / Related Grammar / Tips & Trik, akordion 1-4, kolom Tips Belajar dan Terkait dengan). Ada juga tampilan kartu per level (inspirasi gaya grid, tanpa aset pihak ketiga).
- **Filter**: level, kategori, kesulitan, status belajar, favorit, baru 7 hari, dokumen sumber, kepemilikan, Needs Review, urutan (level, terbaru, terakhir dipelajari, bacaan).
- **Pencarian**: pola (juga bentuk ternormalisasi), hiragana, romaji, arti Indonesia, arti Inggris, kategori, dan isi contoh kalimat.
- **Entri 25 kolom**: pola, hiragana, romaji, arti ID/EN, penjelasan ID/EN, rumus, jenis kata yang disambung, kondisi pemakaian, nuansa, formalitas, pola mirip + perbedaan, kesalahan umum, tips ujian, contoh (furigana + bacaan hiragana dari SudachiPy, terjemahan ID/EN), level, kategori, sumber, catatan pribadi, status belajar. Setiap kolom punya label asal: Dari dokumen / Dibuat AI, perlu dicek / Ditulis user / Analisis morfologi.
- **Tambah Grammar manual + AI Assist**: AI mengisi draft, isi yang sudah diketik user tidak ditimpa, kolom AI yang tidak diubah tetap berlabel AI saat disimpan. Pola milik sendiri bisa diedit dan dihapus. Pola contoh sistem hanya bisa dibaca (catatan, contoh dan sumber tambahan disimpan sebagai data pribadi).
- **Import Dokumen**: drag-drop, banyak file sekaligus, validasi format/ukuran di browser dan magic bytes di server, progres upload dan proses, status per file, error. Format: PDF, DOCX, XLSX (baru), PPTX, TXT, JPG, PNG. Scan dibaca OCR lewat AI vision (pipeline import yang sama).
- **Alur import**: ekstraksi per halaman (referensi halaman dan judul bagian disimpan) -> tahap 1 AI mendeteksi pola dan memisahkannya dari kosakata/kanji/contoh/judul -> klasifikasi level -> tahap 2 pengayaan AI per batch 5 pola -> deteksi duplikat -> tabel review -> masuk library.
- **Klasifikasi level (tidak ada level resmi)**: urutan sumber `document` (dokumen menyebut level secara eksplisit, keyakinan 0,95) > `library` (pola sama sudah ada di library, 0,85) > `ai` (perkiraan AI). Keyakinan < 0,75 atau dokumen bertentangan dengan library = Needs Review. User bisa mengganti level (sumber jadi `user`).
- **Duplikat**: normalisasi NFKC, tanpa ～/〜/~, spasi, tanda kurung (isinya tetap). Status Baru / Sudah ada (milikmu) / Sudah ada (contoh). Aksi: Buat baru, Update milikku, Tambah contoh, Tambah sumber, Lewati. Pola yang muncul berulang dalam satu dokumen digabung jadi satu kandidat.
- **Tabel review**: kolom Pilih, Pola, Hiragana, Level, Arti ID, Meaning EN, Confidence (pola dan level), Duplikat, Aksi. Edit lengkap, ganti level, tolak, pilih banyak, Approve semua, Import terpilih, filter level / Needs Review / tanpa level.
- **Riwayat import** (`/grammar/import`): dokumen, tanggal, status (Uploaded, Processing, Review Required, Completed, Failed), terdeteksi, disetujui, diimport baru, ditolak, error, tombol Buka. Job yang terputus dilanjutkan saat dibuka. Dokumen yang sama (sha256) tidak diproses ulang: hasil lama dibuka lagi.
- Sumber hanya dari metadata dokumen nyata (nama file, halaman, bagian, potongan teks). AI dilarang menulis referensi.

## Perubahan database (migrasi `ceafb49cea1c`)
- `grammar_patterns`: `owner_id` (NULL = sistem), `normalized` (backfill), `romaji`, `category`, `explanation_id/en`, `connections`, `exam_tips`, `similar`, `sources`, `field_origin`, `level_source` (seed/library/document/ai/user), `level_confidence`, `level_needs_review`, `difficulty`, `source_document_id`. Unik global `pattern` diganti 2 indeks unik parsial pada `normalized` (sistem, dan per owner). CHECK untuk level, kesulitan, confidence.
- Tabel baru `grammar_user_states` (PK user_id + grammar_id): status, favorit, catatan, contoh/sumber tambahan, terakhir dipelajari.
- Tabel baru `extracted_grammar`: kandidat import (detected, enrichment, edited, level + sumber + confidence, review_status, action, grammar_id). Unik (job, sequence) dan (job, normalized).
- `extraction_jobs.target` (questions/grammar). Job grammar tidak bisa dijalankan lewat endpoint import soal, dan sebaliknya.
- Seed: 9 pola dasar N5-N3 baru (ditulis orisinal) supaya semua tab berisi, kategori untuk 12 pola lama.

## Tes
- Backend: 112 lulus (6 baru di `tests/test_grammar.py`: level/filter/status, tambah manual + AI Assist + duplikat, import DOCX penuh, PDF scan + Needs Review, XLSX + mode tanpa AI, tolak + isolasi user).
- E2E `e2e/grammar.mjs`: 18/18 acceptance test lulus dengan AI mock (PDF teks dari Chromium, DOCX dari python-docx, PDF scan gambar). Regresi phase3, phase4 (diperbarui ke layout baru), phase8, collect lulus.

## Keterbatasan
- Semua tes memakai AI tiruan. Kualitas deteksi, pemisahan kosakata, perkiraan level, dan pengayaan Gemini sungguhan belum diuji.
- Level JLPT selalu perkiraan. Tidak ada daftar grammar JLPT resmi atau dataset level terbuka berlisensi yang bisa dipakai, jadi tidak ada pencocokan ke daftar acuan eksternal.
- Confidence dari AI adalah penilaian diri model, bukan probabilitas terkalibrasi.
- Mode tanpa AI hanya mengenali baris yang diawali ～.
- Gemini free tier: tahap 1 satu panggilan per bagian dokumen, tahap 2 satu panggilan per 5 pola. Dokumen besar bisa terkena rate limit (job menunggu otomatis lalu lanjut).
- Romaji dari bacaan hiragana tanpa spasi antarkata (mis. nioujite).

## Konfigurasi tersisa
- Tidak ada env baru. Migrasi dan seed berjalan otomatis di build production Vercel.
