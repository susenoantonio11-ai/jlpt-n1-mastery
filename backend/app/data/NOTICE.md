# Sumber data referensi kanji (`kanji_ref.json`)

- Bacaan, arti bahasa Inggris, jumlah goresan, kelas, peringkat frekuensi, dan nomor radikal: **KANJIDIC2**.
  Contoh kata umum dan artinya: **JMdict**. Keduanya milik Electronic Dictionary Research and Development Group (EDRDG),
  dipakai di bawah lisensi Creative Commons Attribution-ShareAlike 4.0
  (https://www.edrdg.org/edrdg/licence.html). File ini adalah turunan, jadi berlisensi CC BY-SA 4.0 juga.
  Diambil dari paket `jamdict-data` 1.5 (PyPI) dan `kanji-data` (github.com/davidluzgouveia/kanji-data, MIT).
- Level JLPT (N1-N5): daftar Jonathan Waller (tanos.co.uk) lewat `kanji-data`. JLPT tidak menerbitkan daftar kanji resmi
  sejak 2010, jadi level ini perkiraan.
- Nama radikal bahasa Inggris dari nama karakter Unicode "KANGXI RADICAL ...".
- Field WaniKani di `kanji-data` sengaja tidak dipakai.

Kolom: s=goresan, g=kelas (1-6 SD, 8 jouyou SMP, 9-10 jinmeiyou), f=peringkat frekuensi koran (1-2500),
j=level JLPT perkiraan, on/kun=bacaan, en=arti Inggris, r=nomor radikal klasik, rc=karakter radikal,
rn=nama radikal (Inggris), w=[kata, bacaan, arti Inggris] kata umum dari JMdict.

# Sumber data kamus kosakata (`vocab_ref.json`)

- Entri, bacaan, kelas kata, dan arti bahasa Inggris: **JMdict** (EDRDG, CC BY-SA 4.0), dari paket `jamdict-data` 1.5.
  Hanya entri bertanda umum (priority) ditambah kata yang ada di daftar JLPT di bawah. File ini turunan, jadi CC BY-SA 4.0.
- Level JLPT kosakata (N1-N5): CSV `src/n1..n5.csv` dari github.com/jamsinclair/open-anki-jlpt-decks (MIT), yang berbasis
  daftar Jonathan Waller (tanos.co.uk). Dicocokkan per pasangan (tulisan, bacaan) supaya homograf tidak tertukar. Perkiraan, bukan resmi.
- Skrip pembuat: `backend/scripts/data_build/build_vocab_ref.py`.

Kolom entri: k=bentuk kanji, r=bacaan, p=kelas kata ringkas, g=arti Inggris per makna, c=1 bila umum, j=level JLPT perkiraan.

# Sumber data database kosakata JLPT (`jlpt_vocab.json`, Vocabulary Library)

- Daftar kata dan level JLPT N5-N1: CSV `src/n1..n5.csv` dari github.com/jamsinclair/open-anki-jlpt-decks (MIT), berbasis
  daftar Jonathan Waller (tanos.co.uk). Kata yang muncul di dua level memakai level termudah. Perkiraan, bukan daftar resmi.
- Arti Inggris, kelas kata, dan pita frekuensi (tag JMdict nfXX/news/ichi, untuk urutan dalam set): **JMdict** (EDRDG,
  CC BY-SA 4.0) dari paket PyPI `jamdict-data` 1.5. File ini turunan, jadi CC BY-SA 4.0.
- Contoh kalimat + terjemahan Inggris: **Tanaka Corpus / Tatoeba** (CC BY 2.0 FR), dari crate `tanaka` 0.1.0 (crates.io) yang
  mendistribusikan ulang `examples.utf` tanpa perubahan. Dipilih kalimat bertanda "~" (contoh yang sudah dicek) bila ada.
  Kolom `x.id` = nomor kalimat Tatoeba (Jepang_Inggris).
- Bacaan hiragana contoh kalimat: SudachiPy (analisis otomatis, bisa keliru, mis. 私 dibaca わたくし).
- Arti dan terjemahan Indonesia TIDAK ada di file ini. Diisi AI saat user menekan "Lengkapi arti Indonesia" (berlabel).
- Skrip pembuat: `backend/scripts/data_build/build_jlpt_vocab.py`.

Kolom entri: t=kata, r=bacaan, l=level (1=N1), g=arti Inggris per makna, p=kelas kata, f=pita frekuensi (kecil = sering),
s=nomor entri JMdict, x=contoh {ja, en, id, r=bacaan}.

# Sumber data Kanji Library per level JLPT (`kanji_library.json`)

- Dataset turunan berlisensi CC BY-SA 4.0. Sumber, versi, lisensi, dan sha256 lengkap: `data/kanji-library/PROVENANCE.md`.
- Karakter, arti Inggris, bacaan, goresan, radikal, kelas, frekuensi: KANJIDIC2 2026-341. Contoh kata: JMdict 2026-12-07.
  Contoh kalimat: Tatoeba lewat JMdict. Urutan goresan: KanjiVG r20260714.
- Level JLPT N5-N1: daftar Jonathan Waller lewat kanji-data commit 7ada8dd, dicek identik dengan Jisho.org (13 Des 2026).
  Perkiraan komunitas, bukan daftar resmi. Kanji jouyou atau ber-level JLPT lama di luar daftar Waller disimpan tanpa level.
- Arti Indonesia tidak ada di file ini. Skrip pembuat: `backend/scripts/data_build/build_kanji_library.py`.
