# Laporan: folder bersama, import soal choukai bergambar, transkrip audio, Kanji dan Kosakata Library

Tanggal: 2026-12-12. Branch `claude/project-thread-kosk6x`.

## 1. Fitur

### Tugas 1: import file soal di tempat yang sama, gambar ikut dijelaskan, transkrip audio
- Di folder Media Library ada tombol **Import file soal ke sini** yang membuka Document Import dengan folder itu terpilih.
- Dialog Proses punya opsi **Dokumen berisi gambar penting (choukai, ilustrasi, grafik)**. Bila dicentang, setiap halaman PDF
  dibaca sebagai gambar oleh AI (prompt `extract-v2`). AI memberi `figure_box` (koordinat 0-1000) dan `figure_description_id`.
  Soal dengan pilihan bergambar diisi pilihan "1".."4".
- Layar review menampilkan **potongan gambar soal** (dipotong di server dengan pypdfium2 + Pillow) dan penjelasan gambar.
  Penjelasan bisa diedit dan potongan bisa tidak disimpan.
- Saat soal disimpan: PNG potongan disimpan sebagai media di folder dokumen, ditempel ke soal (`image_asset_id`), dan
  penjelasannya disimpan sebagai pengayaan `image_description` (asal `ai_generated`/perlu ditinjau bila tidak diedit,
  `user`/terverifikasi bila diedit).
- Pembahasan AI (`enrich-v3`) ikut mengirim gambar soal dan skrip audio. Penjelasan gambar yang ditulis user tidak ditimpa.
- **Transkripsi AI** untuk audio (`POST /media/assets/{id}/transcribe`, prompt `transcribe-v1`): segmen bertimestamp,
  pembicara, kosakata penting (maks 30), ringkasan. Audio sampai 14 MB dikirim inline, lebih besar lewat Gemini Files API.
  Batas 60 MB atau 40 menit.
- Komponen **Transkrip** di Media Library dan detail soal:
  - Mode **Live**: segmen yang sedang diputar disorot, klik segmen untuk melompat ke detiknya.
  - Mode **Catatan**: teks utuh plus daftar kosakata dengan tombol simpan ke kartu hafalan.
  - Label "Dibuat AI, perlu dicek". Skrip yang diedit manual berubah jadi "Ditulis user" dan tidak ditimpa tanpa konfirmasi.

### Tugas 2: folder dulu, lalu tersimpan ke Question Bank dalam folder
- Satu pohon folder (`media_folders`) dipakai bersama oleh media, dokumen import, dan soal.
- Document Import mewajibkan memilih atau membuat folder sebelum upload. Soal yang disimpan dari review otomatis masuk folder dokumen.
- Dokumen bisa dipindah folder dari riwayat import (soalnya ikut pindah).
- Question Bank punya filter **Folder** dan menampilkan nama folder di setiap soal. Form soal punya pilihan folder.
- Media Library menampilkan per folder: jumlah media, dokumen, soal, daftar file soal yang diimport, dan tautan ke soal folder itu.
- Folder yang masih berisi dokumen atau soal tidak bisa dihapus.

### Tugas 3: menu Kanji Library dan Kosakata Library
- Dua menu baru di grup Konten, di bawah Grammar Library.
- **Kosakata Library**: gabungan kosakata dari pembahasan AI soal, kosakata transkrip audio, dan kartu hafalan. Ada jumlah soal
  dan audio tempat kata muncul, status kartu, label asal, dan tombol simpan ke kartu.
- **Kanji Library**: semua kanji yang muncul di teks soal yang bisa kamu lihat, diurutkan dari yang paling sering. Info
  on/kun/arti diambil dari pembahasan AI kind kanji dan kartu kanji. Detail kanji memuat kosakata yang memakai kanji itu dan daftar soalnya.
- Tidak ada tabel baru. Library dirangkum dari data yang sudah ada, jadi selalu sinkron.

## 2. File utama
- Backend baru: `app/services/figures.py`, `app/ai/transcription.py`, `app/services/library_service.py`,
  `app/schemas/library.py`, `app/api/v1/endpoints/library.py`, `tests/test_folder_transcribe_library.py`.
- Backend diubah: import_service, media_service, question_service, ai_service, document_reader, extraction, enrichment,
  provider gemini/anthropic/mock, schemas imports/media/questions, endpoints imports/media/questions, router.
- Frontend baru: `components/media/live-transcript.tsx`, `components/media/folder-select.tsx`, `components/library/*`,
  `app/(app)/library/kanji`, `app/(app)/library/vocabulary`, `lib/library-schemas.ts`.
- Frontend diubah: import-center, job-review, media-library, audio-player, question-detail/form/list, navigation, schemas.
- E2E: `e2e/phase8.mjs` (baru), `e2e/phase3.mjs` (pilih folder sebelum upload).

## 3. Perubahan database
Migrasi `471f0fb55f69` (turun ke `c94928131444`):
- `documents.folder_id`, `questions.folder_id` (FK `media_folders`, ON DELETE SET NULL, berindeks).
- `media_assets.transcript_segments` (JSONB), `transcript_vocab` (JSONB), `transcript_origin`, `transcript_model`.
- CHECK `explanation_kind` ditambah `image_description`. Downgrade menghapus baris `image_description` dulu.
- Dependensi baru: `pypdfium2==5.15.2`, `pillow==13.0.0`.

## 4. Pengujian
- Backend: 99 test lulus (4 test baru: folder dokumen dan soal, ekstraksi gambar choukai, transkrip mock dan konflik skrip user,
  Kanji dan Kosakata Library termasuk isolasi antar user).
- Migrasi diuji upgrade, downgrade -1, upgrade di Postgres lokal.
- `tsc`, `eslint`, `next build` bersih. E2E phase 2 sampai 8 lulus dengan provider AI mock dan storage lokal.

## 5. Keterbatasan (jujur)
- Semua uji memakai **AI mock**. Kualitas nyata transkrip, koordinat gambar, dan penjelasan gambar dari Gemini belum diuji.
  Koordinat gambar dari model bahasa bisa meleset, karena itu ada pratinjau dan tombol untuk tidak menyimpan potongan.
- Jalur **Gemini Files API** (audio di atas 14 MB) sudah ditulis tetapi belum pernah dicoba ke Gemini sungguhan.
- **Kuota**: tier gratis Gemini punya batas permintaan per menit dan per hari (lihat Google AI Studio, angkanya bisa berubah).
  Menurut dokumentasi Gemini, audio dihitung sekitar 32 token per detik, jadi audio 10 menit sekitar 19 ribu token input.
  Mode gambar pada import memakai satu permintaan per halaman. Pakai per soal atau per mondai, jangan satu file ujian penuh.
- **Durasi**: function Vercel dibatasi 300 detik. Transkripsi audio panjang bisa mendekati batas itu. Audio di atas sekitar
  10 menit sebaiknya dipotong dulu.
- **Vercel Blob**: potongan gambar menambah file kecil (PNG) di Blob. Kuota Blob Hobby tetap berlaku.
- Kanji Library baru punya arti dan bacaan untuk kanji yang soalnya sudah dibuatkan pembahasan AI. Kanji lain tampil abu-abu
  "Belum ada info". Belum ada tombol lengkapi massal.
- Library dihitung saat dibuka (tanpa cache). Cukup cepat untuk ratusan sampai beberapa ribu soal, belum diuji di skala lebih besar.

## 6. Langkah berikutnya
- Coba satu PDF choukai asli dan satu audio pendek di produksi untuk memverifikasi Gemini (transkrip, potongan gambar).
- Opsional: tombol "Lengkapi info kanji dengan AI" yang meminta arti beberapa puluh kanji sekaligus.
- Opsional: potong audio panjang per soal langsung di aplikasi.

## 7. Tambahan: detail Kanji Library sesuai mockup
- Halaman baru `/library/kanji/[kanji]`: kartu kanji besar, tombol Play Pronunciation (suara Text-to-Speech bawaan
  browser, bukan rekaman penutur asli), badge level, onyomi/kunyomi, arti Indonesia dan Inggris, panel Info Penting
  (JLPT, jumlah goresan, radikal, frekuensi, jumlah soal), tab Detail / Contoh Kalimat / Sinonim & Antonim / Related Kanji /
  Tips Belajar, Contoh Penggunaan Lain, dan tombol Simpan ke Bookmark (kartu hafalan).
- Data faktual dari sumber terbuka, bukan AI: `backend/app/data/kanji_ref.json` (3.122 kanji) dari KANJIDIC2 dan JMdict
  (EDRDG, CC BY-SA 4.0, atribusi tampil di halaman). Level JLPT adalah perkiraan dari daftar Jonathan Waller karena JLPT
  tidak merilis daftar kanji resmi sejak 2010. Frekuensi = peringkat pemakaian di koran (1-2500). Lihat `app/data/NOTICE.md`.
- Arti Indonesia, penjelasan, contoh kalimat, sinonim/antonim, kanji mirip, dan tips dibuat AI sekali per kanji lewat
  `POST /library/kanji/{kanji}/explain` (prompt `kanji-v1`), disimpan per user di tabel baru `kanji_notes`
  (migrasi `ab12aff52920`), selalu berlabel "Dibuat AI, perlu dicek". Furigana contoh kalimat dibuat Sudachi lokal.
- Bagian yang datanya kosong disembunyikan. Pencarian kanji sekarang juga mencari kunyomi, onyomi, dan arti Inggris di data referensi.
- Gambar ilustrasi di mockup tidak dibuat (tidak ada sumber gambar yang sah untuk setiap kanji).
