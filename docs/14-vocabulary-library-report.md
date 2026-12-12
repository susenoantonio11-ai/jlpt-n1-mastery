# Laporan: Vocabulary Library JLPT N5-N1

## Ringkasan

Halaman `/library/vocabulary` sekarang berisi Vocabulary Library dengan empat tab, mengikuti mockup:
JLPT Vocabulary, My Vocabulary, Vocabulary Study, dan Learning Progress. Navigasi, menu, dan Grammar Library tidak diubah.
Daftar kata lama ("kosakata yang muncul di soal dan audio") tetap ada, sekarang di My Vocabulary > "Ditemukan di soal & audio".

## Data dan sumbernya

| Isi | Sumber | Lisensi | Catatan |
|---|---|---|---|
| 8.031 kata dan level N5-N1 | daftar Jonathan Waller lewat open-anki-jlpt-decks | MIT | Level perkiraan. JLPT tidak merilis daftar resmi sejak 2010 |
| Arti Inggris, kelas kata, frekuensi | JMdict (EDRDG) | CC BY-SA 4.0 | 7.648 kata cocok ke JMdict. Sisanya memakai arti Inggris dari daftar |
| 5.837 contoh kalimat + terjemahan Inggris | Tanaka Corpus / Tatoeba | CC BY 2.0 FR | 73% kata punya contoh |
| Bacaan hiragana contoh | SudachiPy | - | Otomatis, bisa keliru |
| Arti dan terjemahan Indonesia | AI (Gemini), on demand per set | - | Berlabel "AI, perlu dicek" |

Per level: N5 717 kata (8 set), N4 667 (7), N3 2.139 (22), N2 1.809 (19), N1 2.699 (27).
Urutan kata dalam level mengikuti frekuensi JMdict, jadi Set 01 berisi kata yang paling sering dipakai.
Kata pada mockup (躊躇, 乖離, 遜色) tidak ada di daftar N1 Waller. Kata seperti itu tetap bisa ditambah manual.

## Database (migration `dee96cf2b7b1`)

- `jlpt_levels` (N5-N1, isi tetap).
- `vocab_sets`: set sistem (owner_id NULL, 100 kata) dan set pribadi user.
- `vocabulary`: tabel master Phase 1 dipakai ulang, karena belum pernah diisi. Kolom baru: romaji, meanings_en, pos,
  level_source, freq_rank, jmdict_seq, set_id, position, meaning_id_origin. Kolom contoh lama dipindah ke `vocab_examples`.
- `vocab_examples`: contoh kalimat master.
- `study_cards` (koleksi pribadi) mendapat `vocabulary_id`, `jlpt_level`, `set_id`, dan `vocab_source` (manual/automatic).
  Kartu yang diambil dari database merujuk master, jadi datanya tidak disalin.
- Progres belajar memakai `study_cards.status` dan `learning_progress` (SM-2) yang sudah ada. Bookmark memakai `study_cards.bookmarked`.
- Rujukan ke Bank Soal memakai `collection_contexts.question_id` dan tabel `question_vocabulary` (Phase 1).
- Data master diisi oleh `scripts/seed.py --content-only` saat build production. Prosesnya idempoten, dan arti Indonesia yang sudah ada tidak ditimpa.

## API `/api/v1/vocab`

- Ringkasan dan set: `overview`, `progress`, `sets?level&personal`, `POST sets`, `sets/{id}`, `sets/{id}/words`.
- Terjemahan AI: `POST sets/{id}/translate`, 25 kata per panggilan.
- Database: `words?q&level&category`, `words/{id}`, `words/{id}/collect`, `PUT words/{id}/state`.
- Koleksi: `my` (GET dan POST), `my/{card}` (GET, PATCH, DELETE), `my/export.csv`, `POST my/import`.
- Belajar: `study?mode=daily|set|random|incorrect|due`, `POST study/grade`.

Simpan dari Bank Soal (toolbar seleksi di PR 9) sekarang ikut mengisi level, set pribadi, tautan master, dan rujukan soal.

## Hasil 10 kriteria penerimaan

E2E `e2e/vocab.mjs` menghasilkan 12/12 cek lulus. Uji ini memakai AI mock.

1. Level N5 sampai N1 bisa dibuka, dengan total database 8.031 kata.
2. Tiap level punya beberapa set (N1: 27 set).
3. Set 01 N1 berisi 100 kata.
4. Detail kata menampilkan kanji, hiragana, romaji, arti Indonesia (AI, berlabel), arti Inggris, dan contoh dengan bacaan serta terjemahan.
5. Kata 周囲 disorot di Bank Soal, level N3 dipilih, lalu masuk My Vocabulary sebagai Manual dengan kalimat dan tautan soal.
6. Pencarian romaji "taberu" menemukan 食べる di database, dan kata itu bisa disimpan.
7. Duplikat ditolak, baik lewat tambah manual maupun simpan ulang dari Bank Soal (409).
8. Status Mastered tetap tersimpan setelah reload, dan progres set serta statistik ikut berubah.
9. Flashcard bisa dibalik, sembunyikan/tampilkan arti dan contoh berfungsi, nilai SM-2 tersimpan, dan mode "Ulangi yang salah" bekerja.
10. Data Grammar Library tidak berubah, dan halaman /grammar tetap normal.

Tambahan: export dan import CSV (duplikat dilewati), filter Manual/Otomatis, dan tampilan mobile tanpa scroll horizontal.

Hasil tes lain:
- pytest backend: 119 lulus, termasuk 7 tes baru di `tests/test_vocab.py`.
- `alembic check`, tsc, eslint, dan next build bersih.
- E2E regresi lulus: collect 9/9, grammar 18/18, phase4, dan phase8 (disesuaikan ke URL baru).

## Keterbatasan

- Arti Indonesia untuk 8.031 kata belum ada sampai tombol "Lengkapi arti Indonesia" ditekan per set. Satu set butuh 4 panggilan Gemini.
  Hasilnya disimpan di master dan dipakai semua user. Kualitas Gemini belum diuji, karena semua tes memakai mock.
- Level adalah perkiraan dari daftar Waller, bukan daftar resmi. Label dan atribusi menyebutnya di UI.
- Contoh Tatoeba kadang kurang natural. Bacaan otomatis bisa keliru, misalnya 私 dibaca わたくし.
- "Dikuasai" otomatis saat interval SM-2 mencapai 21 hari. Ini aturan aplikasi, bukan standar baku.
- Progres "Total Kosakata" dihitung terhadap seluruh database (8.031 kata), sehingga angkanya kecil di awal.
