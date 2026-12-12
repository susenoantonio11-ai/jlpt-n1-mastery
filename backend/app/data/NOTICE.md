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
