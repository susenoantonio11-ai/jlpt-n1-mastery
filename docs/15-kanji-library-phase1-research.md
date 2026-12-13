# Kanji Library per Level JLPT: Laporan Phase 1 (Riset dan Evaluasi Sumber)

Tanggal riset: 13 Desember 2026. Status: menunggu persetujuan antonio sebelum pengumpulan data dan implementasi.

## 1. Ringkasan

1. JLPT memang tidak menerbitkan daftar kanji per level sejak format baru 2010. Klasifikasi apa pun harus diberi label "perkiraan komunitas", bukan "resmi".
2. Baseline Jonathan Waller **terverifikasi persis** 79 / 166 / 367 / 367 / 1.232 = 2.211 kanji, tanpa duplikat antar level. Angka ini saya hitung ulang dari dua turunan Waller yang dibuat terpisah (dataset `kanji-data` di GitHub dan tag JLPT di Jisho.org), dan keduanya cocok satu per satu (detail di bagian 4).
3. Situs asli Waller (tanos.co.uk) **tidak bisa dibuka** hari ini, baik dari sandbox maupun dari browser di komputer antonio. Jadi verifikasi ke sumber primer belum bisa dilakukan. Ini keterbatasan yang harus ditulis di skripsi.
4. Daftar Waller punya celah yang nyata: 15 kanji jouyou lama tidak ada di daftar mana pun (termasuk 分, 身, 的, 無, 可), 156 kanji jouyou tambahan 2010 tidak masuk, dan 247 kanji jinmeiyou (kanji nama, misalnya 翔, 蓮) masuk ke N1. Rekomendasi cara menanganinya ada di bagian 5.
5. **Tidak ada sumber terbuka yang punya arti Bahasa Indonesia untuk kanji.** KANJIDIC2 hanya punya Inggris, Spanyol, Prancis, Portugis. JMdict tidak punya glos Indonesia. Arti Indonesia harus dibuat (AI berlabel "perlu dicek" atau diisi manual), dan statusnya dicatat per entri.
6. Data aplikasi saat ini memakai snapshot KANJIDIC2/JMdict dari April 2021 (paket `jamdict-data` 1.5). Rilis terbaru yang tersedia adalah KANJIDIC2 database version 2026-341 (7 Des 2026). Saya sarankan diperbarui.

## 2. Status resmi JLPT

- Format baru JLPT (N1 sampai N5) berlaku sejak 2010. Untuk tes baru, Japan Foundation dan JEES tidak menerbitkan Test Content Specification. Alasannya, peserta tidak dianjurkan belajar dari daftar kanji dan kosakata. Pernyataan ini tercatat di FAQ resmi JLPT dan dikutip oleh artikel Wikipedia "Japanese-Language Proficiency Test".
- Situs jlpt.jp sedang dalam mode pemeliharaan saat riset ini (13 Des 2026), jadi halaman FAQ aslinya belum bisa saya kutip langsung. Sebelum dipakai di skripsi, kutipan FAQ sebaiknya dicek ulang di jlpt.jp setelah situs pulih.
- Pembanding sejarah (tes lama sebelum 2010, Test Content Specifications 2004): Level 4 = 103 kanji, Level 3 = 284, Level 2 = 1.023, Level 1 = sekitar 1.926 (kumulatif). Data level lama ini juga tersimpan di field `jlpt` KANJIDIC2 dan berguna untuk cross-check.

## 3. Evaluasi sumber

| # | Sumber | Isi yang relevan | Lisensi | Versi / tanggal | Keputusan |
|---|---|---|---|---|---|
| 1 | JLPT (jlpt.jp, JF dan JEES) | Deskripsi kemampuan per level, contoh soal. Tidak ada daftar kanji | Hak cipta JF/JEES | Situs maintenance 13 Des 2026 | Hanya untuk deskripsi level dan pernyataan "tidak resmi" |
| 2 | Jonathan Waller, JLPT Resources (tanos.co.uk) | Daftar kanji N5 sampai N1 (doc, pdf, anki) | CC BY menurut dua sumber pihak ketiga. Pernyataan lisensi di situs asli belum bisa saya baca | Situs tidak bisa diakses 13 Des 2026 | **Baseline utama level**, diambil lewat turunan yang terverifikasi |
| 3 | "Tanos Japanese" | Ini nama situs Waller yang sama (tanos.co.uk), bukan sumber terpisah | sama dengan #2 | | Digabung dengan #2 |
| 4 | Japan Foundation | Kerangka JF Standard dan bahan ajar Marugoto. Tidak ada daftar kanji per level N | Hak cipta JF | | Tidak dipakai untuk klasifikasi |
| 5 | KANJIDIC2 (EDRDG) | 13.108 karakter: arti Inggris, on/kun, jumlah goresan, radikal klasik, kelas sekolah, frekuensi koran, level JLPT **lama** (1 sampai 4) | CC BY-SA 4.0 | Database version 2026-341, lewat jmdict-simplified 3.6.2 (7 Des 2026) | **Dipakai**: data karakter |
| 6 | JMdict (EDRDG) | 219.426 entri kata, bacaan, tanda kata umum, glos Inggris. Tidak ada glos Indonesia | CC BY-SA 4.0 | Rilis 7 Des 2026 lewat jmdict-simplified | **Dipakai**: contoh kosakata dan furigana |
| 7 | KanjiVG (Ulrich Apel) | SVG urutan goresan per kanji | CC BY-SA 3.0 | Rilis r20260714. Repo saat ini sudah punya 3.123 file | **Dipakai**: animasi stroke order |
| 8 | Jisho.org | Agregator (memakai KANJIDIC2, JMdict, KanjiVG, dan level JLPT dari Waller) | Data mengikuti sumber aslinya | Diakses 13 Des 2026 | **Hanya untuk validasi silang**, tidak disalin ke database |
| 9 | Kanji alive | 1.235 kanji: arti, bacaan + romaji, contoh kata, audio penutur asli, **video stroke order tulisan tangan** | CC BY 4.0 (kecuali dua font) | GitHub kanji-data-media | **Dipakai sebagai pelengkap**: romaji contoh, audio, video stroke, pembanding jumlah goresan |
| 10 | Tatoeba / Tanaka Corpus | Kalimat contoh Jepang + terjemahan, sebagian ada terjemahan Indonesia | CC BY 2.0 FR | Repo saat ini memakai salinan crate `tanaka` | **Dipakai**: contoh kalimat. Ketersediaan terjemahan Indonesia dicek di Phase 2 |
| 11 | `kanji-data` (David Gouveia, GitHub) | Salinan KANJIDIC dalam JSON + field `jlpt_new` dari Waller | Kode MIT, data mengikuti sumber | Commit master per 13 Des 2026 | **Dipakai** sebagai salinan mesin daftar Waller (sudah dicek ke Jisho) |
| 12 | Universitas / institusi Jepang | Saya belum menemukan daftar kanji per level N dari universitas yang berlisensi terbuka. Daftar jouyou (Bunkacho) dan kelas sekolah (MEXT) sudah tercakup di KANJIDIC2 | | | Tidak ada tambahan. Bisa dicari lebih dalam bila dibutuhkan skripsi |

Situs seperti JLPT Sensei atau Nihongo Master juga menerbitkan daftar per level, tetapi lisensinya tidak terbuka dan metodologinya tidak dijelaskan, jadi tidak saya pakai.

## 4. Hasil validasi silang (dihitung ulang, bukan dikutip)

### 4.1 Jumlah per level

| Level | Target Waller | `kanji-data` (jlpt_new) | Jisho.org (tag #jlpt-nX) | Data aplikasi saat ini (`kanji_ref.json`) |
|---|---|---|---|---|
| N5 | 79 | 79 | 79 | 79 |
| N4 | 166 | 166 | 166 | 166 |
| N3 | 367 | 367 | 367 | 367 |
| N2 | 367 | 367 | 367 | 367 |
| N1 | 1.232 | 1.232 | 1.232 | 1.232 |
| Total | 2.211 | 2.211 | 2.211 | 2.211 |

Bukan hanya jumlahnya yang sama. Isi himpunannya juga identik per level: tidak ada satu kanji pun yang beda level antara `kanji-data`, Jisho, dan data aplikasi sekarang (2.211 kanji, 2.211 unik). Hasil tarikan Jisho disimpan sebagai bukti di `docs/evidence/jisho_waller_2026-12-13.json`.

Setiap kanji hanya punya satu level di kedua sumber, jadi tidak ada kanji yang dihitung ulang sebagai kanji baru di level berikutnya.

### 4.2 Perbandingan dengan level JLPT lama (field `jlpt` KANJIDIC2)

Baris = level lama (sebelum 2010), kolom = level Waller.

| Lama \ Waller | N5 | N4 | N3 | N2 | N1 | Tidak ada |
|---|---|---|---|---|---|---|
| Level 4 | 79 | 22 | 1 | 0 | 0 | 1 |
| Level 3 | 0 | 143 | 25 | 12 | 1 | 0 |
| Level 2 | 0 | 1 | 339 | 349 | 44 | 6 |
| Level 1 | 0 | 0 | 2 | 6 | 1.187 | 12 |
| Bukan JLPT lama | 0 | 0 | 0 | 0 | 0 | |

Temuan: N5 Waller adalah himpunan bagian dari Level 4 lama (79 dari 103), dan sisanya bergeser ke N4. Pola ini sesuai dengan cara Waller memecah 4 level lama menjadi 5 level baru.

### 4.3 Celah dan anomali yang harus dicatat

1. **19 kanji ada di daftar JLPT lama tetapi tidak ada di daftar Waller**: 分 (lama Level 4), 里, 身, 的, 無, 可, 坊, 寿, 孝, 畑, 吾, 粧, 丈, 唐, 矩, 慌, 璽, 醇, 汀. Jisho juga tidak memberi level untuk 分, 的, 無, 身. Jadi celah ini ada di daftar Waller itu sendiri, bukan salah konversi.
2. **156 kanji jouyou tambahan revisi 2010** (157 bila 剥 dihitung, misalnya 誰, 俺, 頃, 岡, 阪, 韓) tidak masuk daftar mana pun karena daftar Waller disusun dari daftar lama.
3. **247 kanji jinmeiyou** (bukan jouyou, umumnya kanji nama seperti 翔, 蓮, 丑, 匁) ada di N1. Jisho juga menandainya N1. Semuanya sudah berada di Level 1 tes lama, jadi Waller mewarisinya dari daftar lama.
4. Data pelengkap untuk N1 lebih tipis: 105 dari 1.232 kanji N1 tidak punya peringkat frekuensi koran di KANJIDIC2, dan 264 belum punya contoh kata umum di data aplikasi sekarang.
5. Jumlah goresan Kanji alive berbeda dari KANJIDIC2 untuk 2 kanji (離: 18 vs 19, 極: 13 vs 12). Nilai resmi jouyou adalah 離 = 19 dan 極 = 12, jadi KANJIDIC2 yang dipakai dan selisihnya dicatat.

### 4.4 Cakupan data pelengkap per level

| Level | Kanji | KanjiVG | Kanji alive | Peringkat frekuensi | Contoh kata (data sekarang) |
|---|---|---|---|---|---|
| N5 | 79 | 79 | 79 | 79 | 79 |
| N4 | 166 | 166 | 166 | 166 | 166 |
| N3 | 367 | 367 | 367 | 367 | 367 |
| N2 | 367 | 367 | 366 | 367 | 366 |
| N1 | 1.232 | 1.232 | 245 | 1.127 | 968 |

## 5. Metodologi klasifikasi yang diusulkan

1. **Level utama** = level Waller, diambil dari `kanji-data` dan dikunci dengan cek silang ke Jisho (sudah lolos untuk 2.211 kanji). Disimpan dengan `level_source = 'waller'` dan label tampilan "Perkiraan komunitas (J. Waller), bukan daftar resmi JLPT".
2. **Satu kanji satu level**. Unique constraint di database mencegah duplikat.
3. **Bukti tambahan disimpan, bukan dipakai untuk mengubah level**: level JLPT lama dari KANJIDIC2, status jouyou/jinmeiyou, kelas sekolah, frekuensi. Bila ada pola yang janggal (misalnya level lama 4 tetapi Waller N3), entri diberi catatan perbedaan di tabel klasifikasi per sumber.
4. **Kanji di luar daftar Waller tidak diberi level** (tidak dikarang). Ini termasuk 19 kanji pada 4.3 butir 1 dan 157 jouyou 2010 (156 ditambah 剥, bentuk alternatif 剝), jadi total 176. Pilihan penanganannya perlu keputusan antonio (lihat bagian 9).
5. **Kanji jinmeiyou di N1 tetap N1** sesuai sumber, tetapi diberi kategori "jinmeiyou (kanji nama)" agar bisa disaring.
6. Setiap entri punya `validation_status`: `verified` (semua field faktual dari sumber berlisensi dan lolos cek), `needs_review` (ada selisih antar sumber atau field dari AI), `incomplete` (field wajib kosong karena memang tidak ada di sumber).

## 6. Ketersediaan 19 field yang diminta

| # | Field | Sumber | Catatan |
|---|---|---|---|
| 1 | Kanji | KANJIDIC2 | |
| 2 | Level JLPT | Waller (perkiraan) | 2.211 kanji |
| 3 | Arti Indonesia | **Tidak ada sumber terbuka** | AI berlabel atau manual, status `needs_review` sampai dicek |
| 4 | Meaning English | KANJIDIC2 | |
| 5 | On'yomi | KANJIDIC2 | |
| 6 | Kun'yomi | KANJIDIC2 | Tanda okurigana (titik) disimpan apa adanya, versi tampilan dicatat sebagai transformasi |
| 7 | Romaji | Diturunkan otomatis (Hepburn) dari kana | Transformasi dicatat. Kanji alive punya romaji untuk 1.235 kanji sebagai pembanding |
| 8 | Stroke count | KANJIDIC2 | Dicek silang dengan KanjiVG dan Kanji alive |
| 9 | Stroke order | KanjiVG (SVG), opsional video Kanji alive | 2.211 dari 2.211 tersedia di KanjiVG |
| 10 | Radikal | KANJIDIC2 (nomor radikal klasik) + nama dari Unicode | |
| 11 | Contoh kosakata | JMdict (kata umum yang memuat kanji itu) | Diutamakan kata yang levelnya tidak lebih sulit dari level kanji (memakai daftar kosakata Waller yang sudah ada di aplikasi) |
| 12 | Furigana | Bacaan JMdict | |
| 13 | Romaji contoh | Diturunkan dari bacaan JMdict | Transformasi dicatat |
| 14 | Arti Indonesia contoh | Tidak ada sumber terbuka | AI berlabel atau manual |
| 15 | Meaning English contoh | JMdict | |
| 16 | Contoh kalimat | Tatoeba / Tanaka Corpus | Tidak semua kanji punya kalimat |
| 17 | Terjemahan Indonesia kalimat | Tatoeba (bila ada terjemahan bahasa Indonesia) | Bila tidak ada: AI berlabel atau kosong |
| 18 | Sumber referensi | Tabel sumber per entri | |
| 19 | Status validasi | Dihitung saat impor | |

## 7. Lisensi dan atribusi

| Sumber | URL | Lisensi | Kewajiban atribusi |
|---|---|---|---|
| KANJIDIC2 | https://www.edrdg.org/wiki/index.php/KANJIDIC_Project | CC BY-SA 4.0 | Sebut EDRDG, tautan ke lisensi EDRDG. Data turunan ikut CC BY-SA |
| JMdict | https://www.edrdg.org/jmdict/j_jmdict.html | CC BY-SA 4.0 | Sama dengan KANJIDIC2 |
| jmdict-simplified | https://github.com/scriptin/jmdict-simplified | Data CC BY-SA 4.0, kode MIT | Sebut sebagai salinan JSON |
| KanjiVG | https://kanjivg.tagaini.net | CC BY-SA 3.0 | Sebut Ulrich Apel / KanjiVG |
| Daftar Waller | http://www.tanos.co.uk/jlpt/ | CC BY (dari sumber sekunder) | Sebut Jonathan Waller. Pernyataan lisensi primer perlu dicek ulang saat situs bisa dibuka |
| kanji-data | https://github.com/davidluzgouveia/kanji-data | MIT (kode) | Sebut sebagai jalur pengambilan |
| Kanji alive | https://github.com/kanjialive/kanji-data-media | CC BY 4.0 | Sebut Kanji alive. Mnemonic mereka tidak termasuk lisensi, jadi tidak dipakai |
| Tatoeba | https://tatoeba.org | CC BY 2.0 FR | Sebut Tatoeba dan nomor kalimat |

Catatan: aplikasi ini sudah menampilkan atribusi EDRDG dan KanjiVG. Karena data turunan berlisensi CC BY-SA, file JSON/CSV yang nanti diekspor juga harus CC BY-SA. Tidak ada scraping. Jisho hanya dibaca untuk validasi sekali jalan (sekitar 115 halaman hasil pencarian dengan jeda), hasilnya tidak disimpan sebagai data.

## 8. Arsitektur yang diusulkan (gambaran, detail di Phase 5)

Aplikasi sudah punya beberapa bagian yang bisa dipakai ulang, jadi saya usulkan **memperluas, bukan menduplikasi**:

- Tabel `kanji` (sudah ada sejak Phase 1, saat ini hampir tidak dipakai) diperluas menjadi tabel master: stroke_count, radical, grade, frequency, jlpt_level (FK ke `jlpt_levels` yang sudah ada), category, validation_status.
- Tabel baru: `kanji_readings`, `kanji_meanings` (per bahasa + origin sumber/AI), `kanji_examples` (kata dan kalimat), `kanji_level_sources` (level dari tiap sumber + catatan perbedaan), `kanji_sources` (nama, URL, lisensi, versi, tanggal ambil). Stroke order tetap file KanjiVG statis (tabel `kanji_stroke_orders` hanya menyimpan path dan status cocok/tidak dengan KANJIDIC2).
- Progress dan bookmark user: aplikasi sudah punya `study_cards` (status, bookmarked) + `card_reviews` (log SM-2) untuk kanji. Saya usulkan memakai ini daripada membuat `user_kanji_progress` dan `user_kanji_bookmarks` baru, supaya progress di Kanji Library dan Kosakata & Kanji tidak terpecah. Empat status yang diminta dipetakan ke status yang sudah ada.
- Semua perubahan skema lewat satu migration Alembic yang baru dijalankan di production setelah antonio setuju.

## 9. Keputusan yang dibutuhkan dari antonio

1. **Setujui metodologi bagian 5** (Waller sebagai baseline, kanji di luar daftar tidak diberi level).
2. **Kanji di luar daftar Waller** (19 + 157 = 176): (a) tidak ditampilkan di tab N5 sampai N1, tetapi muncul di bagian terpisah "Di luar daftar JLPT" tanpa level, atau (b) tidak dimasukkan sama sekali. Rekomendasi saya (a), karena 分, 的, 無 adalah kanji dasar yang tetap perlu dipelajari.
3. **Arti Indonesia**: (a) dibuat AI per level dengan label "perlu dicek" dan bisa dikoreksi, atau (b) dikosongkan sampai diisi manual. Rekomendasi saya (a) dengan status `needs_review`.
4. **Pembaruan data ke rilis Desember 2026** (KANJIDIC2 2026-341, JMdict 2026-12-07, KanjiVG r20260714). Rekomendasi: ya.

## 10. Keterbatasan

- Sumber primer Waller tidak bisa diakses, jadi validasi memakai dua turunan independen. Bila skripsi membutuhkan sumber primer, perlu salinan PDF asli tanos.co.uk (misalnya dari arsip yang antonio izinkan untuk diakses).
- Metodologi Waller sendiri tidak terdokumentasi secara publik. Yang bisa dibuktikan hanya hubungan dengan level lama (bagian 4.2).
- Pernyataan JLPT tentang tidak adanya daftar resmi dikutip lewat Wikipedia karena jlpt.jp sedang maintenance.

## 11. Rujukan

- Japanese-Language Proficiency Test, Wikipedia (diakses 13 Des 2026), mengutip FAQ JLPT dan Test Content Specifications 2004.
- EDRDG, KANJIDIC Project dan lisensi EDRDG.
- scriptin/jmdict-simplified, rilis 3.6.2+20261208010459.
- KanjiVG, rilis r20260714, README dan COPYING.
- davidluzgouveia/kanji-data, README (sumber JLPT: halaman JLPT Resources Jonathan Waller).
- kanjialive/kanji-data-media, README (lisensi CC BY 4.0, 1.235 kanji).
- oysteikt/tanos-japanese-word-books (git.pvv.ntnu.no), README: "The data is licensed as CC-BY by Jonathan Waller."
- jamsinclair/open-anki-jlpt-decks (sudah dipakai untuk kosakata), README.
- Jisho.org, pencarian `#jlpt-n1 #kanji` sampai `#jlpt-n5 #kanji` (diakses 13 Des 2026).
