# Laporan: alur belajar dari soal dan choukai (聴解)

## Fitur
1. **Simpan soal hasil ekstraksi ke Question Bank.** Halaman review import kini punya panduan 3 langkah, tombol bulk "Simpan ke Question Bank (n)", dan tautan "Lihat n soal tersimpan" (filter per dokumen sumber).
2. **Kosakata & Kanji** (menu baru `/cards`). Dari "Penjelasan AI" tiap soal, kosakata dan kanji bisa disimpan satu per satu atau "Simpan semua". Kartu dari AI berlabel "Dari AI, perlu dicek" sampai user mengedit atau menandainya sudah dicek. Kartu yang sudah dicek tidak ditimpa AI. Hafalan memakai flashcard dengan jadwal SM-2 (Lupa, Sulit, Ingat, Mudah; Lupa diulang di sesi yang sama). Kartu juga bisa ditambah manual.
3. **Penjelasan AI v2** (`enrich-v2`). Bunpou: pola kalimat (rumus, pemecahan per bagian, petunjuk jawaban) dan rumus sambung tiap grammar. Dokkai: gagasan utama, ringkasan per paragraf, yang ditanyakan, kutipan bukti dari teks beserta terjemahannya, kata penanda. Semua kategori: key point dan daftar kanji (on, kun, arti, kata dari soal).
4. **Media Library** (`/media`). Folder bertingkat (maks 5), upload audio (mp3, m4a, wav, ogg, maks 150 MB) dan gambar (jpg, png, webp, maks 15 MB), pemutar dengan mundur 5 detik dan kecepatan 0.75x sampai 1.25x, skrip audio, catatan.
5. **Import soal choukai** (`/media/chokai`). Upload banyak audio sekaligus, satu kartu soal per audio: jenis soal (課題理解, ポイント理解, 概要理解, 即時応答 3 pilihan, 統合理解), pertanyaan, pilihan, kunci, gambar opsional, skrip. Disimpan sebagai soal kategori listening dengan tag `choukai`.
6. **Choukai di latihan.** Soal listening yang punya audio masuk Practice Center. Skrip audio dan teks bacaan soal listening baru tampil setelah jawaban dibuka. Mock exam tetap tanpa listening.

## Perubahan database (migrasi `c94928131444`)
- Tabel baru `media_folders`, `media_assets`, `study_cards`.
- `questions.audio_asset_id` dan `questions.image_asset_id` (FK ke `media_assets`, SET NULL bila media dihapus).
- Jadwal hafalan kartu memakai `learning_progress` yang sudah ada (item_type vocabulary/kanji).

## Penyajian file
Browser mengupload langsung ke Vercel Blob (folder `media/{user_id}/`). Backend hanya membaca metadata (HEAD), jadi audio besar tidak melewati batas 4,5 MB function. Pemutaran lewat `/api/media?id=...`: backend memeriksa hak akses, lalu Next.js mengalihkan ke URL Blob bertanda tangan berumur 1 jam (mendukung seek). Di development file disimpan di disk dan di-stream FastAPI dengan Range.

## Test
- Backend 95 test lulus (baru: `test_study_cards.py`, `test_media.py`, tambahan enrichment v2 di `test_ai.py`).
- E2E `e2e/phase7.mjs`: pembahasan bunpou, simpan kartu, flashcard, folder dan upload audio yang benar-benar terputar, import choukai, latihan listening. E2E phase 2 sampai 6 diulang dan lulus.

## Batasan
- Belum diuji di produksi dengan Gemini asli. Kualitas pola kalimat dan panduan dokkai bergantung model dan wajib dicek, karena label "Dibuat AI" tetap berlaku.
- Pembahasan lama (enrich-v1) belum punya pola kalimat, key point, atau kanji. Tekan "Buat ulang" untuk soal tersebut.
- Vercel Blob paket Hobby punya kuota penyimpanan dan transfer bulanan. Audio choukai besar, jadi pantau Usage di dashboard Vercel.
- Upload via Blob hanya memeriksa tipe dan ukuran yang dilaporkan Blob, bukan magic bytes (upload lokal memeriksa magic bytes).
- Transkripsi otomatis audio (speech-to-text) belum ada. Skrip diketik atau ditempel dari buku.
- Mode ujian choukai (audio sekali putar, tanpa jeda) belum ada.
