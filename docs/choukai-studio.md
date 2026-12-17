# Choukai Studio — audit dan implementasi

## Audit (sebelum)
- Materi Choukai hanya punya deteksi audio (`choukai_service._apply_detection`). Tidak ada jalur PDF ke soal Choukai; Document Import (`import_service`) menyimpan PDF di S3 tetapi hanya untuk soal teks via AI, dan produksi berjalan tanpa AI (`ai_provider: none`).
- `choukai_questions` tidak punya teks pilihan, jenis form, asal kunci, atau sub-soal. Mondai 5 3番 (質問1/質問2) tidak bisa disimpan.
- Deteksi ulang audio menghapus dan membuat ulang semua soal, sehingga kunci/teks yang diisi manual ikut hilang.
- Skor memakai kunci apa pun, termasuk kunci yang belum diverifikasi.

## Implementasi
| Bagian | File |
|---|---|
| Ekstraksi PDF (text layer, OCR Tesseract jpn, klasifikasi halaman, urai soal, tabel kunci per koordinat) | `backend/app/services/choukai_pdf.py` |
| Job PDF di latar belakang + penggabungan per (Mondai, nomor, sub) + snapshot saat deteksi ulang | `backend/app/services/choukai_studio.py`, `choukai_service.py` |
| Model + migrasi `3b890b75c2df` (aditif) | `backend/app/models/choukai.py`, `alembic/versions/20261217_3b890b75c2df_choukai_studio_pdf.py` |
| Endpoint `GET/POST /choukai/exams/{id}/pdf`, `POST …/pdf/apply`, `GET /choukai/documents/{id}/pages/{n}/preview` | `backend/app/api/v1/endpoints/choukai.py` |
| OCR di image backend | `backend/Dockerfile` (`tesseract-ocr`, `tesseract-ocr-jpn`) |
| Halaman Studio | `frontend/src/components/choukai/choukai-studio.tsx`, route `/practice/choukai/[id]/studio` |
| Lembar soal Exam/Learning menampilkan instruksi + teks pilihan; label 質問 | `choukai-exam.tsx`, `choukai-learning.tsx`, `key-sheet.tsx`, `choukai-detail.tsx` |

Aturan: kunci dan teks tidak pernah dikarang; ketidaksesuaian dicatat, kunci tidak digeser; edit manual tidak ditimpa saat PDF diterapkan ulang; hanya kunci `verified_pdf`/`manually_verified` yang dinilai.

## Hasil nyata — 2015.12.N1.pdf (4 halaman)
- Hal. 1–3: tanpa text layer → OCR (confidence 0,92–0,94), diklasifikasi Listening. Hal. 4: text layer, diklasifikasi kunci.
- Soal terbaca: Mondai 1 (6 soal) dan Mondai 2 (6 soal) dengan 4 pilihan deskriptif; Mondai 3 dan 4 tanpa soal tercetak (pilihan angka, 1–4 dan 1–3 dari instruksi); Mondai 5: 1番/2番 instruksi bersama, 3番 質問1/質問2 dengan pilihan 中村氏/鈴木氏/山本氏/本田氏.
- Kunci: hanya tabel 聴解, 37 sel (6/7/6/14/4), semuanya cocok dengan lembar asli.
- Ketidaksesuaian yang dilaporkan: 問題2 7番 ada di audio dan kunci, tetapi tidak tercetak di PDF.
- Salah baca OCR yang perlu dikoreksi di Studio: 資桂→資料 (M1-2), 短くる→短くする (M1-6), 注意カ→注意力 (M2-5), 間題/開いて di instruksi M1.
- Gabungan dengan audio asli (lokal): 37 baris soal, semuanya berkunci terverifikasi, 37 soal Listening di Question Bank.

## Deploy dan rollback
- Migrasi aditif (kolom/tabel baru, constraint unik diperluas dengan `sub_number`). Rollback: revert merge + `alembic downgrade a1c4e7b2d9f0` (menghapus baris sub-soal ke-2).
- Image backend kini memasang Tesseract; tanpa itu, halaman scan dilaporkan gagal dengan pesan jelas.
