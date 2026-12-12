# Laporan Phase 6: Analytics, SRS, dan Study Planner

Tanggal: 12 Desember 2026

## Fitur yang selesai

| Fitur | Status | Catatan |
|---|---|---|
| Analytics | Berfungsi | Rentang 7, 30, 90 hari, dan 1 tahun. Aktivitas harian (dipadatkan per minggu untuk rentang panjang), tren akurasi mingguan, akurasi dan rata-rata waktu per kategori, akurasi per tingkat kesulitan |
| Penguasaan grammar | Berfungsi | Pola dengan minimal 3 percobaan, diurutkan dari yang paling lemah |
| Soal yang sering salah | Berfungsi | Soal yang dijawab minimal 2 kali dan pernah salah. Mencakup kosakata dan kanji lemah |
| Statistik SRS | Berfungsi | Jumlah soal dilacak, belum dikuasai, sedang dipelajari, matang (interval 21 hari atau lebih), perkiraan review 14 hari, tombol mulai review |
| Riwayat mock exam | Berfungsi | Skor dan estimasi per bagian, dengan disclaimer bukan skor resmi |
| Rekomendasi berbasis data | Berfungsi | Hanya dibuat bila ada minimal 30 jawaban. Setiap rekomendasi menampilkan dasar datanya |
| Study Planner | Berfungsi | Input tanggal ujian, hari belajar, soal per hari, fokus kategori, frekuensi mock. Jadwal sampai 16 minggu |
| Progres otomatis | Berfungsi | Tugas latihan selesai saat jumlah jawaban kategori itu pada hari yang sama mencapai target. Review dari sesi mode review, mock dari mock yang dikumpulkan. Bisa juga dicentang manual |
| Tombol Mulai di planner | Berfungsi | Membuka Practice Center dengan mode, kategori, dan jumlah soal sudah terisi |

## Cara rencana dibuat

- Setiap hari belajar berisi satu tugas review SRS (seperempat target harian, minimal 5 soal) dan satu tugas latihan kategori.
- Kategori dirotasi dengan bobot `1 + (1 - akurasi)` bila kategori itu punya minimal 10 jawaban, lalu diurutkan dengan smooth weighted round-robin. Kategori yang lebih lemah muncul lebih sering.
- Mock mini di hari belajar terakhir setiap N minggu. Minggu terakhir sebelum ujian berisi review dan mock penuh saja.
- Tanggal ujian dan target harian juga disimpan ke pengaturan user, sehingga dashboard memakai angka yang sama.

## Perubahan database

Tidak ada migrasi. Memakai tabel `study_plans`, `study_plan_items`, `learning_progress`, `user_answers`, dan `exam_sessions` yang sudah ada sejak Phase 1.

## Test

- Backend: 5 test baru (`tests/test_analytics_planner.py`), total 84 lulus.
- E2E (`e2e/phase6.mjs`): analytics dan pergantian rentang, membuat rencana, centang manual, tombol Mulai ke Practice Center. E2E Phase 2 sampai 5 dijalankan ulang dan lulus.

## Keterbatasan

- Rekomendasi bersifat heuristik sederhana (selisih akurasi antar kategori, pola grammar di bawah 60%, tren 7 hari). Belum ada model prediksi kelulusan karena data latihan pribadi terlalu sedikit untuk itu.
- SRS baru untuk soal. Kartu kosakata dan kanji terpisah belum ada, jadi kelemahan kosakata dan kanji dilacak lewat soal kategori itu.
- Planner tidak mengirim pengingat (email atau notifikasi). Pengingat muncul saat aplikasi dibuka.
