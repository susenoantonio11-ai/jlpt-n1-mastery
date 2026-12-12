# Laporan Phase 2: Question Bank dan Manual Question Builder

Tanggal: 12 Desember 2026

## Fitur yang selesai

| Fitur | Status | Catatan |
|---|---|---|
| Daftar soal + paginasi | Berfungsi | 20 per halaman, filter tersimpan di URL (bisa dibagikan/di-refresh) |
| Pencarian | Berfungsi | Teks soal, instruksi, bacaan, target, pilihan jawaban, terjemahan, furigana, pola grammar, ID soal. Wildcard `%`/`_` di-escape |
| Filter | Berfungsi | Kategori, pola grammar, kesulitan, dokumen sumber, tag, bookmark, status verifikasi, asal kunci jawaban, pemilik, belum pernah dijawab |
| Urutan | Berfungsi | Terbaru, terlama, ID, kesulitan, akurasi terendah |
| Tambah soal manual | Berfungsi | Validasi di frontend dan backend (pilihan kosong/duplikat, posisi kunci) |
| Edit soal | Berfungsi | Setiap simpan membuat revisi baru (`question_revisions`) |
| Hapus soal | Berfungsi | Soft delete, riwayat jawaban tetap untuk statistik |
| Duplikat soal | Berfungsi | Termasuk soal contoh sistem, hasilnya milik user |
| Bookmark | Berfungsi | Idempoten |
| Catatan pribadi | Berfungsi | Banyak catatan per soal, edit dan hapus |
| Tag | Berfungsi | Per user, case-insensitive, maksimal 20 per soal |
| Riwayat soal | Berfungsi | Revisi (isi saat itu) dan riwayat jawaban user |
| Status verifikasi | Berfungsi | Verified hanya bila kunci jawaban ada |
| Tombol AI Assistant di builder | Belum | Dijadwalkan Phase 4 |

## Aturan data

- Konten asli soal (`questions`, `question_options`) tetap terpisah dari pengayaan (`question_explanations`). Bacaan, terjemahan, dan penjelasan yang ditulis user disimpan dengan `origin=user`.
- Soal tanpa kunci jawaban disimpan dengan `answer_origin=unknown` dan status `needs_review`. Sistem tidak pernah mengisi kunci sendiri.
- Soal contoh sistem (`owner_id NULL`) hanya bisa dibaca dan diduplikat. Soal milik user lain selalu 404.
- 18 soal contoh dan 12 pola grammar (orisinal, status `needs_review`) kini diisi juga di production lewat `python -m scripts.seed --content-only` saat build, tanpa akun demo.

## Perubahan database

Tidak ada migrasi baru. Semua tabel sudah dibuat di Phase 1.

## Test

- Backend: 12 test baru (`tests/test_questions.py`), total 49 lulus.
- E2E (`e2e/phase2.mjs`, Playwright): login, daftar, cari 貫, filter kategori, validasi form, buat soal, tampilkan jawaban, bookmark, catatan, edit + revisi, duplikat, hapus, filter bookmark, soal sistem tanpa tombol edit, tampilan mobile. Tanpa error console.

## Keterbatasan

- Pencarian memakai `ILIKE` + indeks trigram. Untuk kata kunci 1 sampai 2 karakter Jepang, indeks trigram tidak terpakai sehingga query memindai tabel. Aman untuk ribuan soal, perlu dievaluasi bila bank soal mencapai puluhan ribu.
- Tag belum bisa diganti nama secara massal.
