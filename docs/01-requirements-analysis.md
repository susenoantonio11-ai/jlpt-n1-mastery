# Step 1: Analisis kebutuhan dan keputusan teknis yang belum ada

Dokumen ini mencatat celah pada spesifikasi awal, keputusan default yang diambil di Phase 1, dan
keputusan yang masih terbuka. Setiap asumsi diberi label **[ASUMSI]** supaya mudah ditinjau ulang.

## 1. Fakta eksternal yang memengaruhi desain

| Fakta | Dampak desain | Sumber |
|---|---|---|
| JLPT N1 terdiri dari dua sesi: Pengetahuan Bahasa (文字・語彙・文法) + Membaca (110 menit) dan Mendengar (55 menit). | Struktur mock exam dan kategori `exam_session_questions.section`. | [jlpt.jp: Composition of Test Sections](https://www.jlpt.jp/e/guideline/testsections.html), [perubahan waktu N1 (2022)](https://www.jlpt.jp/e/topics/202208051659677223.html) |
| Skor N1 berskala 0 sampai 180, tiga bagian masing-masing 0 sampai 60, lulus minimal 100 dengan batas minimal 19 per bagian. Skor resmi memakai *scaled score* (equating), bukan persentase benar. | Aplikasi **tidak boleh** mengklaim skor resmi. Kolom `exam_sessions.estimated_result` diberi komentar "BUKAN skor resmi JLPT". | [jlpt.jp: Scoring Sections and Pass or Fail](https://www.jlpt.jp/e/guideline/results.html), [Guidebook Executive Summary](https://www.jlpt.jp/e/reference/pdf/guidebook_s_e.pdf) |
| Sejak revisi 2010, JLPT tidak menerbitkan daftar resmi kosakata, kanji, atau grammar per level. | Label level pada `grammar_patterns.jlpt_level` adalah perkiraan dari buku persiapan, disimpan bersama `verification_status`. | [jlpt.jp: FAQ](https://www.jlpt.jp/e/faq/) |
| JMdict dan KANJIDIC2 (EDRDG) berlisensi CC BY-SA 4.0. | Bila dipakai untuk kamus/kanji (Phase 4), wajib atribusi dan share-alike pada data turunan. | [EDRDG Licence](https://www.edrdg.org/edrdg/licence.html) |
| Anthropic tidak menyediakan API embedding sendiri. | Model embedding untuk pgvector harus dipilih terpisah (lihat keputusan terbuka D8). | [Claude Docs: Embeddings](https://docs.claude.com/en/docs/build-with-claude/embeddings) |

## 2. Keputusan yang diambil di Phase 1

| # | Topik | Keputusan | Alasan |
|---|---|---|---|
| A1 | Kepemilikan konten | Soal milik user (`questions.owner_id`). `owner_id = NULL` berarti konten contoh sistem yang terlihat semua user. Tidak ada fitur berbagi publik. **[ASUMSI]** | Menjaga hak cipta (materi upload tidak otomatis tersebar) dan tetap mendukung multi-user. |
| A2 | Autentikasi | Auth sendiri di FastAPI: password Argon2id, access JWT 15 menit dan refresh token 7 hari di cookie httpOnly SameSite=Lax, refresh dirotasi dan pemakaian ulang token lama mencabut semua sesi. | Tidak bergantung vendor auth. Token tidak bisa dibaca JavaScript (mitigasi XSS). |
| A3 | Topologi frontend ke backend | Browser hanya bicara ke Next.js. `/api/*` di-rewrite ke FastAPI. | Satu origin, cookie bekerja tanpa CORS. Backend tetap bisa dipanggil langsung dengan header `Authorization: Bearer`. |
| A4 | CSRF | SameSite=Lax + penolakan request POST/PUT/PATCH/DELETE dengan header `Origin` asing + body JSON. | Cukup untuk API JSON same-origin. Token CSRF eksplisit bisa ditambah bila nanti ada form lintas domain. |
| A5 | Pemisahan konten asli dan AI | Tabel `questions` dan `question_options` hanya menyimpan konten asli. Semua pengayaan (furigana, terjemahan, penjelasan, strategi) ada di `question_explanations` dengan kolom `origin` (`source`, `ai_generated`, `user`, `analyzer`), `verification_status`, `llm_model`, `prompt_version`. | Memenuhi syarat "keep original source data separate" dan membuat setiap output AI dapat ditelusuri. |
| A6 | Asal kunci jawaban | `questions.answer_origin`: `source_document`, `user_verified`, `ai_suggested`, `unknown`. | Mencegah kunci jawaban tebakan AI tampil seolah dari dokumen. |
| A7 | Enum database | VARCHAR + CHECK constraint, bukan tipe ENUM native PostgreSQL. | Menambah nilai enum tidak perlu `ALTER TYPE` yang sulit di-rollback. |
| A8 | ID soal | UUID sebagai primary key, ditambah kode manusiawi `Q-000123` dari sequence. | UUID aman untuk URL publik, kode mudah dirujuk user. |
| A9 | Dashboard | Semua angka dihitung langsung dari `user_answers` (tanpa tabel agregat). Rekomendasi hanya muncul bila ada pola grammar dengan minimal 3 percobaan dan akurasi di bawah 70%. | Satu sumber kebenaran. Sesuai syarat "jangan buat rekomendasi tanpa data". Bila data besar, tambahkan materialized view. |
| A10 | Streak | Dihitung per hari kalender di zona waktu user (`user_settings.timezone`, default Asia/Jakarta). Streak tetap hidup bila belum belajar hari ini tetapi belajar kemarin. | Menghindari streak "putus" karena perbedaan UTC. |
| A11 | Rate limit | slowapi in-memory: 120/menit default, 10/menit untuk login/register. | Cukup untuk satu instance. Multi-instance perlu Redis (D9). |
| A12 | Bahasa UI | Bahasa Indonesia ditulis langsung di komponen. **[ASUMSI]** | i18n (Inggris opsional) dijadwalkan setelah UI stabil. |

## 3. Keputusan yang masih terbuka (perlu dipilih sebelum phase terkait)

| # | Topik | Opsi | Rekomendasi awal | Phase |
|---|---|---|---|---|
| D1 | OCR Jepang untuk dokumen hasil scan | Tesseract `jpn` + `jpn_vert`, PaddleOCR, Google Cloud Vision, atau model vision LLM (Claude) | PyMuPDF untuk PDF ber-teks. Untuk scan: vision LLM dengan output JSON terstruktur + Tesseract sebagai fallback lokal. Perlu benchmark pada 20 sampai 30 halaman nyata, termasuk teks vertikal (縦書き) dan furigana kecil. | 3 |
| D2 | File `.doc` (Word lama) | python-docx tidak bisa membaca `.doc`. | Konversi dengan LibreOffice headless di worker. | 3 |
| D3 | Job queue untuk ekstraksi | Celery/RQ + Redis, atau antrean berbasis PostgreSQL (`SELECT ... FOR UPDATE SKIP LOCKED`) | Antrean PostgreSQL dulu (tabel `extraction_jobs` sudah siap) agar tidak menambah Redis. | 3 |
| D4 | Penyimpanan file | Local disk atau S3-compatible (MinIO, R2, S3) | Local di dev, S3-compatible di production. Interface `storage_backend` sudah ada di config. | 3 |
| D5 | Furigana | SudachiPy + SudachiDict-full, atau MeCab + UniDic | SudachiPy (sesuai spesifikasi). Bacaan kontekstual tetap bisa salah (mis. 今日 きょう/こんにち, 上手 じょうず/うわて), jadi hasilnya disimpan sebagai `origin=analyzer` dan bisa dikoreksi. | 4 |
| D6 | Audio listening | Upload audio + transkrip, atau TTS | Upload audio milik user. TTS tidak disarankan untuk latihan N1 karena intonasi tidak natural. | 3 dan 5 |
| D7 | Privasi data ke LLM | Dokumen user dikirim ke provider LLM. | Wajib persetujuan eksplisit saat upload (`documents.rights_confirmed`), kebijakan retensi, dan opsi menonaktifkan AI. | 3 |
| D8 | Model embedding (pgvector) | Voyage, OpenAI, atau model lokal (mis. multilingual-e5-large, 1024 dimensi) | Kolom `vector(1024)` disiapkan. Dimensi akan disesuaikan lewat migrasi saat model dipilih. | 4 |
| D9 | Rate limit multi-instance | Redis | Diperlukan saat deploy lebih dari satu instance backend. | Deploy |
| D10 | Kontrol biaya AI | Kuota per user, cache hasil pengayaan per soal | Pengayaan disimpan per soal (`question_explanations`), sehingga satu soal cukup diproses sekali. | 4 |
| D11 | Verifikasi email dan reset password | Perlu penyedia email | Belum ada di Phase 1. | 2 atau 6 |
| D12 | Algoritma spaced repetition | SM-2 atau FSRS | Skema `learning_progress` kompatibel dengan SM-2. FSRS lebih akurat menurut studi open-spaced-repetition, bisa dievaluasi di Phase 6. | 6 |

## 4. Risiko utama

1. **Akurasi konten bahasa Jepang.** Output AI untuk grammar N1 bisa terdengar meyakinkan tetapi keliru. Mitigasi: validasi skema, label asal konten, layar verifikasi, dan status `needs_review` secara default.
2. **Prompt injection dari dokumen.** Teks hasil ekstraksi diperlakukan sebagai data: dikirim di blok terpisah dari instruksi sistem, output wajib lolos skema, dan tidak ada tool yang bisa dipicu dari isi dokumen.
3. **Hak cipta.** Banyak buku soal N1 berhak cipta. Aplikasi menyimpan konten per user dan tidak menyediakan fitur publikasi.
