# Provenance dan lisensi dataset Kanji Library MANABI

Dataset ini adalah **turunan** dari sumber berlisensi terbuka di bawah. Karena KANJIDIC2, JMdict, dan KanjiVG berlisensi
ShareAlike, file di folder ini (JSON dan CSV) berlisensi **CC BY-SA 4.0** dan wajib menyebut sumber berikut.

**Level JLPT di dataset ini adalah perkiraan komunitas (daftar Jonathan Waller), bukan daftar resmi JLPT.**
Japan Foundation dan JEES tidak menerbitkan daftar kanji per level sejak format tes baru 2010.

| Sumber | URL | Lisensi | Versi / tanggal data | Diambil | Bukti integritas | Dipakai untuk |
|---|---|---|---|---|---|---|
| KANJIDIC2 (EDRDG) | https://www.edrdg.org/wiki/index.php/KANJIDIC_Project | CC BY-SA 4.0 | database version 2026-341, file 2026-12-07 | 13 Des 2026 lewat jmdict-simplified 3.6.2+20261208010459 (`kanjidic2-all`) | sha256 zip b93c9f39...a3654 | Karakter, arti Inggris, on/kun, goresan, radikal, kelas, frekuensi, level JLPT lama |
| JMdict (EDRDG) | https://www.edrdg.org/jmdict/j_jmdict.html | CC BY-SA 4.0 | 2026-12-07 | 13 Des 2026 lewat jmdict-simplified (`jmdict-examples-eng`) | sha256 zip ce9c3752...593d0 | Contoh kata, bacaan, arti Inggris, tautan kalimat |
| Tatoeba / Tanaka Corpus | https://tatoeba.org | CC BY 2.0 FR | ditautkan di JMdict 2026-12-07 | 13 Des 2026 (di dalam file JMdict) | nomor kalimat di kolom `source_ref` | Contoh kalimat + terjemahan Inggris |
| KanjiVG | https://kanjivg.tagaini.net | CC BY-SA 3.0 | rilis r20260714 (`kanjivg-20260714-main.zip`) | 13 Des 2026 | sha256 zip b5df6cd2...1a7fc | Urutan goresan (frontend/public/kanjivg) |
| Daftar kanji Jonathan Waller | http://www.tanos.co.uk/jlpt/ | CC BY (menurut sumber sekunder, pernyataan primer belum terbaca karena situs tidak bisa dibuka 13 Des 2026) | field `jlpt_new` di github.com/davidluzgouveia/kanji-data commit 7ada8dd (2 Mar 2019, kode MIT) | 13 Des 2026 | sha256 561b72ea...d4fa4 | Level N5-N1 |
| Jisho.org | https://jisho.org | Tidak disalin ke dataset | pencarian `#jlpt-nX #kanji` | 13 Des 2026 | docs/evidence/jisho_waller_2026-12-13.json | Validasi silang daftar Waller saja |
| Kanji alive | https://github.com/kanjialive/kanji-data-media | CC BY 4.0 | `language-data/ka_data.csv` cabang master | 13 Des 2026 | sha256 7b463876...baf65 | Pembanding jumlah goresan, penanda video tulisan tangan |

Atribusi yang ditampilkan di aplikasi:

> Data kanji: KANJIDIC2 dan JMdict dari EDRDG (CC BY-SA 4.0), urutan goresan KanjiVG oleh Ulrich Apel (CC BY-SA 3.0),
> contoh kalimat Tatoeba (CC BY 2.0 FR). Level JLPT perkiraan dari daftar Jonathan Waller (CC BY), bukan daftar resmi JLPT.

## Cara membangun ulang

```bash
cd backend
bash scripts/data_build/fetch_kanji_sources.sh /tmp/kanji-sources   # unduh + cek sha256
python -m scripts.data_build.build_kanji_library /tmp/kanji-sources
```

Build gagal bila level Waller tidak identik dengan bukti Jisho atau jumlah per level bukan 79/166/367/367/1.232.
Daftar transformasi data ada di `validation_report.md`.

## Isi folder

| File | Isi |
|---|---|
| `kanji_library.json` | Semua 2.387 entri (2.211 berlevel + 176 di luar daftar Waller) dengan metadata sumber |
| `kanji_library.csv` | Satu baris per kanji |
| `kanji_examples.csv` | Contoh kata dan kalimat (satu baris per contoh) |
| `level_comparison.csv` | Level per sumber: Waller, Jisho, JLPT lama (KANJIDIC2) |
| `validation_report.md` | Ringkasan validasi per level, jumlah temuan, dan transformasi |

## Yang sengaja tidak ada

- **Arti dan terjemahan Bahasa Indonesia.** Tidak ada sumber terbuka. Diisi AI di aplikasi dengan label "AI, perlu dicek".
- Terjemahan Indonesia dari Tatoeba. File ekspor Tatoeba ada, tetapi belum bisa diunduh dari lingkungan build (situs memakai
  pemeriksaan bot). Bisa ditambahkan nanti dari `downloads.tatoeba.org/exports/per_language/ind/`.
- Mnemonic Kanji alive (tidak termasuk lisensi CC BY) dan data WaniKani.
