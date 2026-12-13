# Kanji Library per Level JLPT: Laporan Data dan Skema (Phase 2 sampai 5)

Tanggal: 13 Desember 2026. Lanjutan dari `docs/15-kanji-library-phase1-research.md`, yang disetujui antonio dengan empat
keputusan: Waller sebagai baseline, kanji di luar daftar disimpan tanpa level, arti Indonesia dari AI berlabel, dan data
diperbarui ke rilis Desember 2026.

Status: data dan skema siap. **Migration `8011c021e095` belum dijalankan di production** dan menunggu izin antonio.
Frontend belum disentuh.

## 1. Hasil data

| Level | Kanji | verified | needs_review | Ada contoh kata | Ada contoh kalimat | Ada KanjiVG |
|---|---|---|---|---|---|---|
| N5 | 79 | 79 | 0 | 79 | 79 | 79 |
| N4 | 166 | 166 | 0 | 166 | 166 | 166 |
| N3 | 367 | 367 | 0 | 367 | 367 | 367 |
| N2 | 367 | 366 | 1 | 366 | 367 | 367 |
| N1 | 1.232 | 1.231 | 1 | 1.041 | 974 | 1.232 |
| Di luar daftar (tanpa level) | 176 | 167 | 9 | 148 | 140 | 176 |
| **Total** | **2.387** | 2.376 | 11 | 2.167 | 2.093 | 2.387 |

- `needs_review` hanya dipakai untuk konflik jumlah goresan antar sumber (9 kanji di mana KanjiVG mengikuti hitungan
  alternatif KANJIDIC2, misalnya 牙 4 vs 5, dan 2 kanji di mana Kanji alive berbeda: 離, 極).
- 61 kanji punya level Waller yang "melompat" dibanding level JLPT lama (misalnya Level 2 lama menjadi N1). Ini dicatat di
  `kanji_level_sources.note` dan `level_comparison.csv`, tetapi tidak mengubah level, karena metodologi yang disetujui
  memakai satu sumber utama.
- Contoh kata hanya diambil dari kata umum JMdict atau kata yang ada di daftar kosakata Waller. Jadi 220 kanji (kebanyakan
  kanji nama di N1) memang tidak punya contoh kata, daripada diberi kata langka yang menyesatkan.
- Arti Indonesia: 0 dari sumber. Kolom disiapkan untuk AI (berlabel) dan koreksi user.
- File urutan goresan dibuat ulang dari KanjiVG r20260714 dengan format yang sama. Hanya 4 file berubah isinya dan 2 file
  baru, sisanya identik. Ini juga membuktikan format lama konsisten.

Semua angka di atas dihitung ulang oleh skrip build dan seed, bukan diketik manual. Lihat `data/kanji-library/validation_report.md`.

## 2. File deliverable

| Deliverable | Lokasi |
|---|---|
| Laporan riset sumber | `docs/15-kanji-library-phase1-research.md` |
| Tabel perbandingan klasifikasi | `data/kanji-library/level_comparison.csv` + tabel `kanji_level_sources` |
| Database kanji lengkap (JSON) | `data/kanji-library/kanji_library.json`, ringkas untuk seed: `backend/app/data/kanji_library.json` |
| CSV | `data/kanji-library/kanji_library.csv`, `kanji_examples.csv` |
| SQL schema + migration | `backend/app/models/kanji_library.py`, `backend/app/models/content.py` (Kanji), `backend/alembic/versions/20261213_8011c021e095_*.py` |
| Provenance dan lisensi | `data/kanji-library/PROVENANCE.md`, `backend/app/data/NOTICE.md` |
| Skrip pengambilan dan build | `backend/scripts/data_build/fetch_kanji_sources.sh`, `build_kanji_library.py` |
| Seed (import ke database) | `backend/app/seed/kanji_seed.py`, dipanggil `python -m scripts.seed --content-only` |
| Tes | `backend/tests/test_kanji_library.py` |

## 3. Skema

```
jlpt_levels (sudah ada) 1──* kanji
kanji 1──* kanji_readings        (on/kun, romaji, sumber)
kanji 1──* kanji_meanings        (en dari KANJIDIC2, id dari AI/user, origin)
kanji 1──* kanji_examples        (kata JMdict, kalimat Tatoeba, terjemahan id + origin)
kanji 1──1 kanji_stroke_orders   (jumlah goresan KanjiVG, cocok/tidak, path file, ada video)
kanji 1──* kanji_level_sources   (level per sumber: waller, jisho_check, kanjidic2_old_jlpt + catatan)
kanji_sources 1──* (semua tabel di atas lewat source_id)
kanji 1──* study_cards.kanji_id  (progress, status, bookmark per user, sudah ada)
study_cards 1──* card_reviews    (log review SM-2, sudah ada)
```

Keputusan desain:

1. **Tabel `kanji` yang sudah ada diperluas**, bukan dibuat tabel baru. Kolom baru: level_source, old_jlpt_level, position,
   category, grade, frequency, radical, validation_status, issues, notes, origin, meanings_en, meaning_id_origin.
2. **`user_kanji_progress` dan `user_kanji_bookmarks` tidak dibuat.** Aplikasi sudah punya `study_cards` (status, bookmarked)
   dan `card_reviews` (SM-2). Cukup tambah `study_cards.kanji_id` + unique index (user_id, kanji_id). Dengan begitu progress di
   Kanji Library, Kosakata & Kanji, dan flashcard tetap satu.
3. Pemetaan empat status yang diminta ke data yang sudah ada:

   | Status di UI | Aturan |
   |---|---|
   | Belum dipelajari | Belum ada kartu, atau kartu status `new` |
   | Sedang dipelajari | Kartu status `learning` atau `familiar` |
   | Sudah dikuasai | Kartu status `mastered` |
   | Perlu diulang | Jadwal SM-2 sudah jatuh tempo, atau review terakhir dinilai `again` |

4. Validasi di database: unique (character), unique per (kanji, jenis, bacaan) dan (kanji, jenis, posisi), FK level ke
   `jlpt_levels`, CHECK goresan 1 sampai 64, CHECK kategori, CHECK status validasi, CHECK "level wajib punya sumber",
   CHECK arti bersumber wajib punya source_id.
5. Deteksi duplikat dilakukan dua kali: di skrip build (gagal bila duplikat) dan di `kanji_seed.validate` sebelum menulis.
6. Seed idempoten (sidik jari file). Arti dan terjemahan Indonesia yang sudah diisi tidak ditimpa. Kanji yang keluar dari
   dataset hanya dicabut levelnya, tidak dihapus, karena bisa dirujuk soal atau kartu.
7. Migration aman untuk baris lama: baris `kanji` lama dengan level tanpa sumber ditandai `legacy` sebelum constraint dipasang.
   Downgrade sudah diuji (downgrade lalu upgrade lagi di database lokal).

## 4. Rencana integrasi API (Phase 6 dan 7)

Endpoint baru di `/kanji-library` (router baru, Kanji Library lama di `/library/kanji` tetap jalan sampai frontend pindah):

| Method | Path | Isi |
|---|---|---|
| GET | `/kanji-library/levels` | Per level N5 sampai N1 + "Di luar daftar": total, dipelajari, belum, dikuasai, perlu diulang, persen |
| GET | `/kanji-library?level=5&q=&status=&strokes_min=&strokes_max=&category=&sort=frequency|strokes&page=` | Daftar kartu kanji |
| GET | `/kanji-library/{char}` | Detail: arti en/id + origin, on/kun + romaji, radikal, goresan, path KanjiVG, contoh kata dan kalimat, sumber, status user |
| POST | `/kanji-library/{char}/status` | Ubah status (membuat kartu `study_cards` dengan kanji_id bila belum ada) |
| POST | `/kanji-library/{char}/bookmark` | Toggle bookmark |
| POST | `/kanji-library/{char}/translate` | Isi arti dan terjemahan Indonesia lewat Gemini, simpan origin `ai_generated` |
| GET | `/kanji-library/quiz?level=&mode=meaning|reading|wrong` | Soal tebak arti, tebak bacaan, atau ulang yang salah. Pengecoh diambil dari kanji level sama |
| GET | `/kanji-library/export?format=json|csv&level=` | Ekspor sesuai lisensi CC BY-SA |

Flashcard, latihan menulis (komponen stroke-order yang sudah ada), dan spaced repetition memakai `/cards/review` dan
`card_reviews` yang sudah ada, difilter `kanji_id IS NOT NULL` dan level.

Frontend mengikuti aturan desain Kosakata & Kanji (token `.manabi-omatsuri`, pill, panel rounded-3xl, judul dengan terjemahan
Jepang di bawahnya), tab N5 sampai N1, 4 kartu statistik di bawah, background `kanji-shrine-background.webp` 40% tajam dan
60% kabur dengan pendeta Shinto yang sedang menulis tetap terlihat, dan judul tanpa kotak seperti Grammar Library.

## 5. Yang perlu izin antonio

1. **Menjalankan migration `8011c021e095` di production (Neon)**. Ini terjadi otomatis saat PR di-merge, karena build Vercel
   menjalankan `alembic upgrade head` lalu `scripts.seed --content-only` (mengisi 2.387 kanji, sekitar 10 detik di lokal).
   Migration hanya menambah tabel dan kolom, tidak menghapus data. Saya tidak bisa membaca isi tabel `kanji` production saat
   ini (akses baca diblokir mode otomatis), jadi migration ditulis aman untuk baris lama apa pun.

## 6. Keterbatasan

- Verifikasi daftar Waller belum ke sumber primer (tanos.co.uk tidak bisa dibuka).
- Terjemahan Indonesia dari Tatoeba belum diambil karena situs memakai pemeriksaan bot.
- Contoh kata dipilih otomatis dengan aturan tetap. Hasilnya masuk akal untuk kanji umum, tetapi tetap perlu dicek manual
  bila dipakai sebagai bahan skripsi.
