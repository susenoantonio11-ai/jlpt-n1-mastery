# Laporan Phase 5: Practice Center dan Mock Exam

Tanggal: 12 Desember 2026

## Fitur yang selesai

| Fitur | Status | Catatan |
|---|---|---|
| Mode belajar | Berfungsi | Kunci, terjemahan, dan penjelasan langsung muncul setelah menjawab. Jawaban dikunci. Sesi otomatis selesai saat semua soal terjawab |
| Mode ujian | Berfungsi | Jawaban bisa diganti, kunci baru terlihat setelah dikumpulkan. Timer opsional 1 sampai 240 menit |
| Mode review | Berfungsi | Soal yang jatuh tempo SRS atau jawaban terakhirnya salah |
| Mode acak dan bookmark | Berfungsi | Filter kategori, tingkat kesulitan, jumlah soal |
| Tandai soal (mark for review) | Berfungsi | Ditampilkan di grid navigasi |
| Mock exam mini, setengah, penuh | Berfungsi | 30, 50, dan 70 soal untuk 言語知識・読解 dengan waktu 40, 75, dan 110 menit. Bila soal kurang, mock tetap dibuat (minimal 10 soal) dan waktunya diskalakan |
| Timer di server | Berfungsi | Batas waktu dicek di backend dengan toleransi 20 detik. Lewat dari itu sesi dikumpulkan otomatis dengan status `expired` |
| Hasil dan estimasi skor | Berfungsi | Skor per kategori. Untuk mock: estimasi 0 sampai 60 per bagian dengan penanda batas 19 |
| SRS (SM-2) | Berfungsi | Setiap jawaban memperbarui `learning_progress`. Mode belajar langsung, mode ujian dan mock saat dikumpulkan |
| Riwayat sesi | Berfungsi | Di Practice Center dan Mock Examination, sesi berjalan bisa dilanjutkan |

## Aturan data

- Hanya soal dengan kunci dari dokumen sumber atau yang diverifikasi user yang ikut dinilai. Soal dengan kunci saran AI hanya ikut bila user menyalakan opsinya, dan hasilnya diberi peringatan "AI Suggested Answer (Requires Verification)".
- Soal 聴解 (listening) tidak ikut karena belum ada audio.
- Kunci jawaban tidak dikirim ke browser sebelum waktunya (mode ujian dan mock), jadi tidak bisa diintip lewat DevTools.
- Estimasi skor mock hanya persentase benar dikali 60. Skor resmi JLPT memakai skala hasil equating, jadi angka ini bukan prediksi skor resmi. Batas lulus resmi N1 (total 100/180, minimal 19 per bagian) dikutip dari jlpt.jp.

## Perubahan database

Tidak ada migrasi. Memakai tabel `practice_sessions`, `practice_session_items`, `user_answers`, dan `learning_progress` yang sudah dibuat di Phase 1.

## Test

- Backend: 8 test baru (`tests/test_practice.py`), total 79 lulus.
- E2E (`e2e/phase5.mjs`): mode belajar sampai hasil, mode ujian dengan timer (kunci tidak bocor, jawaban bisa diganti, soal tidak dijawab tampil), mock mini sampai estimasi skor, riwayat sesi.

## Keterbatasan

- Kualitas latihan bergantung pada isi bank soal. Akun baru hanya punya soal contoh, jadi mock penuh baru berarti setelah kamu mengimpor cukup banyak soal.
- Kuota kualitas SM-2 diturunkan dari benar/salah dan lama menjawab (benar dalam 20 detik = 5, lebih dari 90 detik = 3). Ini heuristik, bukan penilaian diri seperti Anki.
- Bagian 聴解 belum ada, jadi estimasi total kelulusan tidak bisa dihitung.

## Berikutnya

Phase 6: halaman Analytics, antrean review SRS, dan Study Planner.
