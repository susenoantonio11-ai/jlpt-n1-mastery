# Koleksi kanji dan kosakata terpusat

Alur: seleksi teks Jepang -> toolbar kecil (Kosakata / Kanji / Jelaskan) -> identifikasi tanpa AI -> modal preview
(data kamus + isian AI berlabel) -> cek duplikat -> simpan ke library yang sudah ada + konteks kalimat asli.

## Yang dipakai ulang
- `study_cards` tetap menjadi isi Kosakata Library dan Kanji Library (keduanya sudah membaca tabel ini), jadi tidak ada
  tabel `user_kanji`/`user_vocabulary` baru. Review SRS tetap lewat `learning_progress` (jumlah review, terakhir direview).
- Data kanji `kanji_ref.json` (KANJIDIC2) dan analisis morfologi SudachiPy yang sudah ada.

## Perubahan database (migration 092a2d60b0ff)
- `study_cards`: kolom `status` (new/learning/familiar/mastered, CHECK), `bookmarked`, `difficulty` (1-5, CHECK), `tags`.
- Tabel baru `collection_contexts`: kalimat asli, bacaan kalimat (analisis), terjemahan + asalnya, modul sumber (CHECK),
  label sumber, `question_id`/`document_id` (FK SET NULL), catatan, waktu. FK ke kartu CASCADE, data per user.

## Backend
- `POST /collect/identify`: kanji tunggal / kata / kata majemuk / bentuk berubah (食べます -> 食べる) / ungkapan / frasa.
- `POST /collect/preview`: data kamus (JMdict atau KANJIDIC2), romaji, bacaan kalimat, cek duplikat.
- `POST /collect/enrich`: AI hanya menerima kata + kalimatnya + data kamus. Output JSON terstruktur.
- `POST /collect` dengan `action` create / update / add_example / add_context. create menolak duplikat (409).
- `GET /collect/recent`, `DELETE /collect/contexts/{id}`, filter `status`/`pos`/`jlpt`/`sort` di library.
- Duplikat kosakata = bentuk kamus sama dan bacaan sama. Homograf (生物 せいぶつ/なまもの) tidak digabung.
- Asal tiap field disimpan di `details.field_origin` (kamus / AI / user / analisis).

## Frontend
- `CollectProvider` di app shell + `CollectZone` (pembungkus tanpa gaya) di Bank Soal, Bacaan, Latihan, Import review,
  AI Tutor, detail Kanji, detail Kosakata. Modul baru cukup membungkus kontennya dengan `CollectZone`.
- Toolbar: furigana tidak ikut terseleksi, di HP muncul di bawah seleksi, Esc menutup, tombol bisa difokus keyboard.
- Library: "Baru dikoleksi", filter status/kelas kata/JLPT, panel "Koleksi kamu" (status, konteks). Memuat ulang lewat event.

## Tes
- Backend 106 tes lulus (6 tes baru di `tests/test_collect.py`).
- `e2e/collect.mjs`: 9 acceptance test lulus dengan AI mock. Regresi phase5 dan phase8 lulus.

## Batasan
- AI hanya diuji dengan mock. Isi Gemini asli belum dicek.
- Stroke order tidak ditampilkan: KANJIDIC2 tidak punya datanya.
- Kosakata Library mengelompokkan per tulisan, jadi dua homograf yang sama-sama disimpan tampil sebagai satu baris
  (kartu dan konteksnya tetap terpisah di database).
- Seleksi di dalam tombol pilihan jawaban tidak didukung supaya tidak mengganggu klik jawaban.
- Kamus kosakata hanya ~31 ribu entri umum. Kata langka ditandai "tidak ada di kamus" dan bacaannya dari analisis/AI.
