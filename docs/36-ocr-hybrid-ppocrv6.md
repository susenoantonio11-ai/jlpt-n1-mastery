# 36. OCR hybrid PP-OCRv6 + cross-check untuk dokumen JLPT

Status: diimplementasikan Desember 2026, dibangun di atas docs/34 (OCR lokal Tesseract di AI Worker) dan docs/35
(screening JLPT, garis bawah, manifest halaman). Tidak ada worker, database, bucket, Redis, atau sistem upload baru.

## Masalah

Tesseract jpn (docs/34) salah membaca kanji dan kana di PDF scan N1 (contoh produksi: 語彙 → 語菓, 貿易 → 罰易,
聞いて → 開いて, きょう → きよう). Confidence Tesseract ~0,9 tidak mencerminkan akurasi teks. Garis bawah 漢字 hampir
tidak pernah lolos karena posisi huruf Tesseract tidak akurat.

## Arsitektur (semua di VPS Awan, worker yang sama)

```
Content Studio -> backend (PostgreSQL: extraction_jobs.pages JSONB, tabel yang sudah ada)
  document_reader: PyMuPDF memeriksa SETIAP halaman (page_router)
     digital  -> text layer asli (urut baca), tanpa OCR ulang, garis bawah dari geometri PDF (docs/35)
     scan     -> unit scan, dikirim ke AI Worker
     mixed    -> unit scan + info area gambar; worker memakai text layer + OCR hanya area gambar
     blank    -> tetap dicatat di manifest (blank_or_noncontent)
  AI Worker (Celery, antrean "transcription", --pool=solo) per halaman:
     1. render PyMuPDF 300 DPI
     2. PP-OCRv6 small (deteksi + recognisi, ONNX CPU) dengan bbox per baris dan per huruf
     3. preprocessing OpenCV terjaga: upscale bila huruf kecil, deskew, denoise, CLAHE, rotasi 90/180/270.
        Variasi hanya dipakai bila skor recognizer naik >2% dibanding gambar asli; selain itu dicatat "ditolak"
     4. pemulihan area tinta di luar baris terdeteksi (★ sendirian, nomor kecil) -> recognisi ulang
     5. cross-check baris mencurigakan dengan recognizer PP-OCRv6 medium + Tesseract jpn (crop baris)
     6. koreksi deterministik Jepang (一/ー, tanda hubung antar angka) dengan provenance
     7. garis bawah dari bbox huruf + garis horizontal (underline.py), span disimpan dengan offset dan bbox
     -> callback /internal/documents/{id}/page: teks (<u> markup), confidence, engine, status, detail
```

### Pemicu cross-check
Skor baris < 0,90, huruf non-JIS (hanzi sederhana seperti 压), pola rawan ukuran kana (きよ, フア, つた, baris diawali
ア/イ/エ/オ), kurung tidak berpasangan (41]から45]), nomor soal tidak berurutan, pilihan jawaban 1-4 tidak lengkap.

### Aturan keputusan (tidak ada pilihan acak)
1. Beda hanya ukuran kana → hasil recognizer medium pada crop baris (Tesseract dan model small sering sama-sama salah).
2. Salah satu pembanding sama dengan utama → `agreed`.
3. Utama menjatuhkan kurung, pembanding identik selain kurungnya dan seimbang → pembanding (`brackets_by:*`).
4. Dua pembanding sepakat dan berbeda dari utama → mayoritas 2 dari 3 (`majority`).
5. Huruf non-JIS dibetulkan pembanding yang selebihnya identik → `non_jis_fixed_by:*`.
6. Selain itu → teks utama dipertahankan, ketiga versi disimpan, `needs_review`.
Batas biaya: maksimal 80 baris dan 90 detik cross-check per halaman (`skipped_budget` dicatat).

## Penyimpanan (tanpa migrasi)

Per unit di `extraction_jobs.pages` (JSONB yang sudah ada): `route`, `ocr_status`
(extracted | needs_review | blank_or_noncontent | failed), `ocr_detail` (baris + bbox + skor + sumber + status,
konflik dengan semua alternatif, span garis bawah: teks, offset, halaman, bbox point PDF, metode, confidence,
preprocessing, peringatan, detik). Ukuran detail dibatasi 200 KB per halaman (baris dipangkas lebih dulu).
Teks asli OCR tetap di `raw_text`/unit untuk audit. Retry/callback ganda tetap idempotent (run + ocr_done, docs/34).

## Manifest dan gate

`page_manifest` menambah status `needs_review` (konflik OCR belum terselesaikan, garis bawah tidak pasti, atau
confidence halaman < 0,80) beserta route, engine, jumlah konflik. Halaman `needs_review` ikut memblokir status
Ready/publish sampai admin meninjau dan meng-acknowledge (endpoint yang sudah ada).

## Content Studio

Panel screening: klik nomor halaman membuka review OCR. Gambar halaman asli dengan kotak setiap baris (merah = konflik,
kuning = dikoreksi, biru = dipulihkan) dan garis bawah terdeteksi, berdampingan dengan teks hasil (garis bawah tampil
bergaris bawah), daftar konflik dengan semua versi engine, preprocessing, dan peringatan. Endpoint admin:
`GET /api/v1/imports/jobs/{id}/pages/{n}/ocr` dan `/pages/{n}/image`. Edit/Save/Reject/Publish kandidat tetap
memakai alur yang sudah ada.

## Model dan resource

- PP-OCRv6 (PaddleOCR) "multi", mendukung Jepang (kanji, hiragana, katakana) + Inggris, format ONNX dari RapidOCR
  3.10.1. Tanpa paddlepaddle, tanpa GPU. File: det small 9,9 MB, rec small 21 MB, rec medium 77 MB
  (det medium tidak dipakai: ~55 dtk/halaman di CPU tanpa beda akurasi berarti).
- Cache: `/models/ocr` di volume `manabi_models_prod` (sama dengan Whisper). Unduh sekali dari modelscope
  (resolve/v3.10.0) dan diverifikasi sha256. Prefetch: `python -m app.services.ocr_models /models/ocr all`.
- RAM puncak pipeline ~0,9 GB (2 thread). Model dilepas setelah setiap dokumen (`OCR_KEEP_MODELS_LOADED=false`)
  supaya Whisper di container yang sama tetap punya ruang (limit worker 2,4 GB). Dimuat sekali per dokumen.
- Kecepatan (CPU 4 core container uji): 7-25 dtk/halaman termasuk cross-check. Halaman bacaan panjang paling lama.
- Konfigurasi worker: `OCR_ENGINE` (ppocrv6 | tesseract), `OCR_MODEL_DIR`, `OCR_MODEL_SIZE`, `OCR_CROSSCHECK_SIZE`
  (medium | none), `OCR_THREADS` (2), `OCR_MODEL_DOWNLOAD`, `OCR_KEEP_MODELS_LOADED`.
- Fallback: model/library tidak tersedia atau error di satu halaman → Tesseract (perilaku docs/34) dan dicatat.

## Benchmark

`backend/scripts/ocr_benchmark.py --pdf X --gt DIR [--mode baseline pipeline]`. Ground truth tidak disimpan di repo
(repo publik, teks soal berhak cipta). Lihat hasil dan caveat di laporan thread. CER dihitung setelah NFKC,
penghapusan spasi, dan penyeragaman tanda hubung antar angka saja.

## Lisensi dependency

rapidocr Apache-2.0, onnxruntime MIT, opencv-python-headless Apache-2.0, model PP-OCRv6 Apache-2.0,
PyMuPDF AGPL-3.0 (kode MANABI publik di GitHub).

## Rollback

`OCR_ENGINE=tesseract` di env worker lalu restart worker = kembali ke pipeline docs/34 tanpa deploy. Rollback penuh:
`manabi-deploy.sh rollback`. Tidak ada migrasi database dan tidak ada perubahan bucket. Data baru hanya kunci
tambahan di JSONB yang diabaikan versi lama.

## Segmentasi soal (detektor pola, `rule_extractor.py`)

Prinsip: satu nomor soal = satu record (stem, pilihan 1-4, garis bawah sendiri). Soal berikutnya, header `問題N`,
label `読解/文法/聴解`, dan nomor halaman cetak (`/ 2 /`) selalu menutup soal sebelumnya, jadi teks atau pilihan soal
lain tidak bisa bocor.

Format hasil OCR yang dikenali (semua diuji di `tests/test_rule_extractor_segmentation.py`):

| Format | Contoh | Catatan |
|---|---|---|
| Nomor kotak/siku | `[24]もはや`, `［25］`, `【26】` | teks boleh menempel ke nomor |
| Kotak hilang | `25はなはだしい`, `6宿題が…` | hanya bila pilihan menyusul |
| Kotak terbaca angka bulat | `③この地域…` | jadi soal 3 |
| Digit kotak hilang | `6` setelah soal 25 | dikoreksi jadi 26 dari urutan, ditandai di `uncertain_spans` |
| Nomor tidak terbaca sama sekali | `四帯びる`, kalimat tanpa nomor | nomor disimpulkan dari urutan, ditandai |
| Pilihan tanpa spasi | `1現代の…`, `2存じ上げています3お目に…` | wajib berurutan 1-4 |
| Pilihan 2x2 | `1 … 2 …` / `3 … 4 …` | |
| Rumpang wacana | `41 1 私の 2 そんな彼女の …` | stem `（41）`, tipe text_grammar |
| Soal lintas halaman | stem di hlm 2, pilihan di hlm 3 | state antarunit (`rule_state_in/out` di unit JSONB) |
| Blok contoh | `(問題例)` / `(解答の仕方)` | tidak menjadi soal |
| 聴解 | `1番`, `5 番`, `質問1` | kategori listening, nomor `N番` |

Konteks antarhalaman (section aktif, instruksi, nomor terakhir, mode 聴解, baris soal yang belum selesai) dibawa dari
unit ke unit. Karena itu `step()` memproses unit berurutan: unit berikutnya menunggu bila unit sebelumnya masih
menunggu hasil OCR AI Worker.

Benchmark kelengkapan soal: `<gt_dir>/questions.json` (`{"4": {"24": 4, "25": 4}}`) dipakai `scripts/ocr_benchmark.py`
untuk menghitung soal lengkap (record sendiri, jumlah pilihan sama, tanpa kebocoran) pada hasil OCR dan pada teks GT.

Hasil uji 15-12.pdf (12 halaman, contoh soal N1 dari pengguna), per halaman seperti alur produksi:

| | soal terdeteksi | soal 1-70 lengkap 4 pilihan tanpa bocor |
|---|---|---|
| sebelum (Tesseract + detektor lama) | 21 | 4 |
| Tesseract + detektor baru | 70 | 41 |
| PP-OCRv6 + detektor baru | 85 (70 + 15 聴解) | 70 |

Catatan jujur: jumlah soal yang diharapkan (1-70 dan 15 butir 聴解) dibaca dari dokumen itu sendiri, belum dari GT
yang diverifikasi manusia. Kelengkapan struktur tidak sama dengan teks benar 100%: masih ada salah baca huruf
(mis. kana kecil ゃ/っ terbaca besar, dan teks tegak 縦書き yang kehilangan tanda baca), yang ditandai needs_review.

## Update 2026-12-18: 縦書き re-read, official PaddleOCR evaluation, extraction mode menu

**Vertical text (縦書き).** The PP-OCRv6 recognizer is trained on horizontal lines, so vertical columns lost
characters (ー, small kana, brackets, punctuation). After `merge_vertical`, each vertical block on a scanned page is
re-read by `reread_vertical`: columns are cut into character cells by ink projection, rotated glyphs (ー, brackets)
are turned back, 、。 and small kana are moved to their horizontal position, and each column is recognized as one
horizontal line. The re-read replaces the text only when its length is close to the original (the old text stays in
`alternatives.before_vertical_reread`). Measured on a 読解 page of the user's 15-12 sample (vertical passage, 209
chars, ground truth kept outside the repo): CER 13.4% -> 1.4%. The 2015.12.N1 GT pages are unchanged (0.02%).

**Official PaddleOCR (paddleocr 3.8.0 + paddlepaddle 3.3.1, CPU) was evaluated and not adopted.** Same PP-OCRv6
medium weights we already run through ONNX, but on the 2015.12.N1 GT pages (2 threads, oneDNN off because it crashes
in 3.3.1): CER 0.29% (current pipeline 0.02%), ~100 s/page (current ~12 s), peak RSS ~7 GB (worker limit 2.44 GiB),
and the vertical passage was worse than ours. PP-StructureV3 adds more models on top of that, so it does not fit the
existing worker either. The pipeline keeps PaddleOCR's models (PP-OCRv6) through RapidOCR/ONNX Runtime.

**Extraction mode menu.** Content Studio offers two adjacent buttons for every extraction: "Process without AI"
(this pipeline) and "Process with AI" (`extraction_mode: "ai"`, pages read as images by the configured provider).
With no GEMINI_API_KEY / ANTHROPIC_API_KEY the AI button is disabled and the API answers 422 `ai_not_configured`.
Anthropic effort is `AI_EFFORT` (default high).
