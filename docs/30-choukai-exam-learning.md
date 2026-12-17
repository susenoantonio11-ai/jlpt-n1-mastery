# 30. Choukai: satu audio utuh menjadi Exam Mode dan Learning Mode

Sumber: mockup "Choukai Exam Mode" dan "Learning Mode", prototype HTML `MANABI_Choukai_UI_Prototype`, dan
`MANABI_Choukai_Master_Specification.md` (17 Desember 2026).

## Konsep

User mengunggah SATU audio choukai utuh (mis. 60 menit) ke Media Library. File asli disimpan di S3 VPS Awan dan
tidak pernah dipotong. Worker mentranskripsi dengan timestamp, lalu backend mendeteksi struktur ujian
(問題一 ... 問題五, nomor 一番 ... yang di-reset tiap Mondai) sehingga setiap soal menjadi **klip virtual**
`[audio_start, audio_end)` di atas file asli. Materi yang sama dipakai dua mode:

- **Exam Mode**: timer, satu klip per soal berurutan, lembar jawaban A-D, navigator per Mondai, tanpa
  transkrip, kunci, atau pembahasan (dikunci di server).
- **Learning Mode**: audio sinkron transkrip, segmentasi, topik, soal dan jawaban, pembahasan, kosakata.

Alur: Media Library → pilih materi Choukai → Exam/Learning Mode → hasil dan evaluasi.

## Gap analysis (17 Desember 2026)

| Kebutuhan | Sudah ada | Gap |
|---|---|---|
| Upload audio ke S3 + metadata | `media_assets`, upload presign S3 (Garage) | - |
| Transkripsi bertimestamp | `transcription_jobs`, `transcript_segments`, worker VPS (PR 67, 68) | - |
| Segmentasi topik | `transcript_topics` (TextTiling) | - |
| Deteksi Mondai/nomor soal + batas audio | - | **Fase 1** `choukai_structure.py` |
| Template struktur yang bisa diatur | - | Fase 2 (tabel + seed, bukan hardcode) |
| Materi, Mondai, soal dengan timestamp | `questions.audio_asset_id` saja | Fase 2 (tabel choukai_*, migrasi non-destruktif) |
| Progress bertahap di Media Library | progress job transkripsi | Fase 3 (tahap deteksi, validasi, review) |
| Learning Mode | player audio, live transcript | Fase 4 |
| Exam Mode + hasil | Mock Exam (timer, sesi, jawaban) | Fase 5 (klip virtual, lembar jawaban per Mondai) |
| Practice Center Listening + review manual | Practice Center | Fase 6 |

## Fase 1: deteksi struktur (`backend/app/services/choukai_structure.py`)

Murni Python, tanpa database dan tanpa model, jadi bisa dipanggil API maupun worker.

1. **Normalisasi**: NFKC (angka lebar penuh), katakana → hiragana, bilangan kanji/kana/arab 1-99.
2. **Kandidat penanda** per segmen: `問題N` / `もんだいN` / `Mondai N`, `N番` / `Nばん`, dan `例` (contoh).
   Penolakan: `一番目`, `3番線`, `1番地`, `問題ない`, `例えば`. Posisi dinilai: berdiri sendiri atau di awal
   segmen diikuti tanda baca = jelas; menempel di tengah kalimat (一番大切 = "paling") = lemah.
3. **State machine**: Mondai baru me-reset nomor. Hanya nomor berikutnya yang diterima; nomor mundur diabaikan;
   lompatan hanya dari penanda jelas dan ditandai. Penanda tentatif diganti penanda jelas bernomor sama.
   Nomor kembali ke 1番 setelah Mondai lengkap = penanda Mondai berikutnya terlewat (disimpulkan, wajib review).
4. **Batas**: `audio_start` = penanda (bisa diatur), `audio_end` = penanda berikutnya (termasuk jeda menjawab),
   `speech_end` = akhir ucapan terakhir. Contoh (例) tidak masuk soal 1.
5. **Validasi**: jumlah per Mondai dibanding template, `marker/sequence/boundary/overall_confidence`, durasi klip
   terlalu pendek/panjang. Penanda hilang tidak menggeser soal lain: soal ditandai `missing`, status materi
   `needs_review`. Status `ready` hanya bila semua soal terdeteksi tanpa keraguan.

Ambang belum dikalibrasi dengan audio nyata; gunakan audio JLPT N1 Listening 2015 di fase 8.

## Sesi tersimpan di database (fase 3)

Semua progres Exam Mode dan Learning Mode disimpan di PostgreSQL, tidak di perangkat:

- `choukai_attempts`: satu sesi per user, materi, dan mode. Menyimpan posisi soal terakhir, batas waktu
  (Exam Mode, dihitung server), jumlah terjawab, dan salinan hasil saat dikumpulkan (`result` JSONB), jadi
  riwayat tetap utuh walau kunci atau struktur materi diubah kemudian. Hanya satu sesi `in_progress` per
  user + materi + mode (indeks unik parsial), sehingga membuka halaman lagi selalu melanjutkan sesi yang sama.
- `choukai_responses`: jawaban dan tanda per soal, disimpan otomatis (PATCH digabung tiap ~350 ms, dicoba
  ulang bila jaringan gagal). `is_correct` diisi saat dikumpulkan.
- Waktu habis: jawaban setelah `deadline_at` + 30 detik ditolak (`choukai_time_up`) dan sesi langsung dinilai
  dari jawaban yang sudah tersimpan. Hal yang sama terjadi bila user kembali setelah waktu habis.
- Kunci dan pembahasan Exam Mode baru dikirim setelah sesi dikumpulkan.

Endpoint: `POST /choukai/exams/{id}/attempts` (mulai atau lanjutkan; `restart: true` untuk sesi baru),
`GET /choukai/exams/{id}/attempts` (riwayat), `GET|PATCH /choukai/attempts/{id}`,
`POST /choukai/attempts/{id}/submit`. Endpoint lama `POST /exams/{id}/score` (tanpa penyimpanan) dihapus.
Daftar materi menampilkan jumlah ujian, skor terakhir dan terbaik, serta sesi yang belum selesai.
