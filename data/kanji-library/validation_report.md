# Laporan validasi dataset Kanji Library

Dibangun 2026-12-13 oleh `backend/scripts/data_build/build_kanji_library.py`.

## Cek wajib (build gagal bila tidak lolos)

- Level Waller (kanji-data) identik dengan bukti Jisho untuk 2211 kanji: lolos
- Jumlah per level = 79/166/367/367/1.232: lolos ({5: 79, 4: 166, 3: 367, 2: 367, 1: 1232})
- Duplikat kanji di dataset: 0
- Kanji Waller yang tidak ada di KANJIDIC2: 0

## Ringkasan per level

| Level | Kanji | verified | needs_review | incomplete | Ada contoh kata | Ada contoh kalimat | Ada KanjiVG |
|---|---|---|---|---|---|---|---|
| N5 | 79 | 79 | 0 | 0 | 79 | 79 | 79 |
| N4 | 166 | 166 | 0 | 0 | 166 | 166 | 166 |
| N3 | 367 | 367 | 0 | 0 | 367 | 367 | 367 |
| N2 | 367 | 366 | 1 | 0 | 366 | 367 | 367 |
| N1 | 1232 | 1231 | 1 | 0 | 1041 | 974 | 1232 |
| Di luar daftar | 176 | 167 | 9 | 0 | 148 | 140 | 176 |

## Jumlah temuan (issues)

- `level_shift_vs_old_jlpt`: 61
- `no_example_sentence`: 294
- `no_example_word`: 220
- `no_frequency`: 182
- `stroke_count_variant`: 9
- `stroke_mismatch_kanjialive`: 2

Arti Indonesia: 0 dari sumber terbuka (tidak tersedia). Akan diisi AI berlabel `needs_review` di aplikasi.

File urutan goresan KanjiVG yang ditulis ulang: 3035

## Transformasi data

1. On'yomi disimpan dalam katakana seperti KANJIDIC2. Romaji diturunkan otomatis (Hepburn sederhana, app/services/romaji.py).
2. Kun'yomi disimpan apa adanya (titik = batas okurigana, tanda - = imbuhan). Bentuk tampilan/romaji membuang titik dan tanda -.
3. Jumlah goresan = nilai pertama strokeCounts KANJIDIC2. Nilai lain (bila ada) disimpan sebagai catatan.
4. Nama radikal = nama karakter Unicode KANGXI RADICAL (huruf kecil). Karakter radikal = U+2F00 + nomor - 1 dinormalisasi NFKC.
5. Contoh kata dipilih otomatis dari JMdict: kata yang memuat kanji itu, diurutkan dari level kosakata Waller yang tidak lebih sulit, lalu tanda umum JMdict, lalu pita frekuensi, lalu panjang kata.
6. Glos Inggris contoh kata = maksimal 3 glos dari sense pertama JMdict, digabung dengan '; '.
7. Contoh kalimat = kalimat Tatoeba yang ditautkan JMdict ke sense kata contoh (atau kata lain yang memuat kanji itu), harus memuat kanji tersebut.
8. Urutan goresan KanjiVG: hanya path goresan (id kvg:XXXXX-sN) diurutkan menurut N, plus posisi angka goresan. Path tidak diubah.
