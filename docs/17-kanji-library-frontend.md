# Kanji Library per Level JLPT: API, Halaman, dan Fitur Belajar (Phase 6 dan 7)

Tanggal: 13 Desember 2026. Lanjutan dari docs/15 (riset sumber) dan docs/16 (data dan skema, PR #43).

## 1. Fitur

Halaman `/library/kanji` diganti total dengan halaman baru berbasis tabel `kanji` hasil PR #43.

- Tema "kanji-shrine": gambar kuil Shinto musim gugur dari antonio (`frontend/public/themes/kanji-shrine-background.webp`).
  Desktop: gambar mulai setelah sidebar dengan lebar penuh, 40% atas tajam (pendeta menulis kanji, torii, Fuji, pagoda),
  60% bawah blur bawaan gambar lalu memudar ke ivory #FFF7F0. HP: gambar digeser ke kiri supaya pendeta tetap terlihat.
- Format Kosakata & Kanji: wrapper `manabi-glass manabi-omatsuri manabi-kanji`, VkOrnaments, judul tanpa kotak
  "Kanji Library" dengan 漢字ライブラリ dan BrushLine tepat di bawahnya, pill merah vk-red, panel rounded-3xl.
- Tab level N5, N4, N3, N2, N1 dan "Di luar daftar" (176 kanji jōyō atau JLPT lama yang tidak ada di daftar Waller,
  tampil tanpa level). Tiap tab menampilkan jumlah kanji, sudah dipelajari, belum dipelajari, dan progress (dikuasai).
- Catatan bahwa level adalah perkiraan komunitas, bukan daftar resmi, selalu tampil di bawah tab.
- Daftar: pencarian (kanji, arti Inggris atau Indonesia, kana, romaji, lintas level), filter status, jumlah goresan,
  kategori jōyō/jinmeiyō, bookmark, urutan frekuensi atau goresan, 60 kartu per halaman.
- Panel detail (kanan di desktop, lembar bawah di HP): kanji besar, level, goresan, kategori, arti Indonesia (label
  "AI, perlu dicek" bila dari AI), arti Inggris, radikal, on'yomi dan kun'yomi dengan romaji, animasi urutan goresan
  KanjiVG + latihan menulis, contoh kata JMdict (level kosakata bila ada), contoh kalimat Tatoeba (nomor kalimat),
  status, bookmark, jadwal SRS, sumber dan lisensi, isu validasi, tautan ke halaman catatan AI lama.
- Tombol "Lengkapi arti Indonesia dengan AI" per kanji dan per level (20 kanji per klik, memakai kuota AI).
- 4 statistik di bawah: Total Kanji, Sudah Dipelajari, Bookmark, Progress Belajar. Semua dari `/kanji-library/overview`.
- Ekspor CSV dan JSON per level dengan lisensi dan atribusi.

Fitur belajar (tab Flashcard, Kuis, Latihan menulis):

- Flashcard: sumber jatuh tempo, belum dipelajari, bookmark, semua. Nilai Lupa/Sulit/Ingat/Mudah masuk SM-2 yang sama
  dengan Kosakata & Kanji (`card_review_log.review_card`).
- Kuis tebak arti dan tebak bacaan, 10 soal, pengecoh dari level yang sama. Jawaban salah = "Lupa" sehingga kanji
  berstatus Perlu diulang. Tombol "Ulangi yang salah" membuat kuis dari kanji berstatus Perlu diulang.
- Latihan menulis: tampil arti dan bacaan, user menulis, lalu membuka urutan goresan dan menilai diri sendiri.

Status belajar: Belum dipelajari, Sedang dipelajari, Sudah dikuasai, Perlu diulang (lihat aturan di docs/16 bagian 3).

## 2. File

- Backend: `app/api/v1/endpoints/kanji_library.py`, `app/services/kanji_library_service.py`,
  `app/schemas/kanji_library.py`, `app/ai/kanji_translate.py`, mock di `app/ai/providers/mock.py` dan `mock_enrichment.py`.
- Frontend: `components/kanji/kanji-library-page.tsx`, `kanji-detail-panel.tsx`, `kanji-practice.tsx`,
  `lib/kanji-library-schemas.ts`, tema baru di `components/theme/scene-backdrop.tsx`.
- `components/library/kanji-library.tsx` (halaman lama) dihapus. Halaman `/library/kanji/[char]` (catatan AI dan
  kemunculan di soal) tetap ada.
- `components/cards/stroke-order.tsx`: tata letak memakai container query supaya muat di panel sempit.

## 3. Perubahan database

Tidak ada migrasi baru. Satu perbaikan data di seed: baris kanji lama yang menyimpan arti Indonesia kosong ('')
sempat ditandai origin 'user' oleh migrasi 8011c021e095. Seed sekarang mengubahnya menjadi NULL di setiap deploy
(idempoten), supaya tombol terjemahan AI bisa mengisinya. Migrasi 8011c021e095 juga diperbaiki untuk database baru.

## 4. Tes

- Backend: 149 lulus (termasuk 7 tes API dan tes baru pembersihan arti kosong).
- E2E baru `e2e/kanji-library.mjs`: 11/11 lulus (AI mock). Tes lama yang menyentuh halaman kanji diperbarui:
  `collect.mjs` 9/9, `kosakata-kanji.mjs` lulus, `phase8.mjs` lulus. Error konsol dev "instant navigation" (sudah ada
  di main) disaring di ketiga tes tersebut.

## 5. Keterbatasan

- Arti Indonesia belum ada sama sekali sampai diisi AI (tidak ada sumber terbuka berbahasa Indonesia).
- Kualitas terjemahan Gemini di production belum diverifikasi.
- Video tulisan tangan Kanji alive belum diputar di aplikasi. Panel hanya menautkan ke situs Kanji alive.
- Bagian "Kanji yang baru dikoleksi" dari halaman lama tidak dipindahkan. Kanji yang disimpan lewat toolbar koleksi
  tetap terbaca statusnya di halaman baru.
