# 35. Screening JLPT lengkap: section, 読解 N1 tanpa heading, garis bawah 漢字, 聴解

Status: diimplementasikan Desember 2026. Spesifikasi sumber: paket `MANABI_JLPT_Screening_Complete_With_Listening`
(master prompt + acceptance checklist). Semua proses berjalan di backend dan AI Worker VPS Awan yang sudah ada
(Tesseract lokal, faster-whisper lokal), tanpa API AI eksternal. Tidak ada tabel baru dan tidak ada migrasi.

## Masalah yang diperbaiki

- Soal 漢字読み hasil OCR kehilangan garis bawah (mis. 友人にピアノの伴奏を頼まれた, kata 伴奏 tidak ditandai), jadi
  soal tidak bisa dijawab. Confidence selalu 55% (angka tetap), tidak ada informasi section.
- Tidak ada peta section lintas halaman, bacaan N1 tanpa heading 読解 tidak dikenali, soal 聴解 tidak punya relasi audio,
  dan halaman gagal tidak memblokir publish.

## Alur

1. Pass 1 (sudah ada): semua halaman dibaca (text layer atau OCR lokal per halaman di AI Worker).
   - Baru: `app/services/underline.py` mendeteksi garis horizontal tipis di bawah huruf pada gambar halaman
     (scan: gambar OCR 300 DPI + kotak huruf Tesseract; PDF digital: render pdfium + kotak huruf text layer).
     Hasilnya markup `<u>…</u>` di teks halaman. Garis tabel/bingkai dan goresan huruf tidak dihitung; yang ambigu
     tidak ditebak.
   - Detektor pola (`rule_extractor`) mengubah markup menjadi `target_text` + `underlined_spans` (teks, offset, halaman).
2. Pass 2 (`app/services/jlpt_screening.py`, dipanggil saat job selesai dan lewat tombol Re-run screening):
   - manifest semua halaman (`extracted`, `blank_or_noncontent`, `failed`, `skipped`, `not_processed`, `queued`);
   - timeline section dari heading (言語知識（文字・語彙）, 文法, 読解, 聴解, heading gabungan N1/N2 dan N3-N5, variasi
     OCR seperti 聽解) dan instruksi 大問;
   - bacaan panjang + bukti struktur (kalimat, paragraf, cue 筆者/本文/下線部, beberapa soal) = 読解, termasuk N1 tanpa
     heading. 文章全体の内容を考えて (文章の文法) tetap 文法. Ambang per level di `READING_THRESHOLDS`;
   - bacaan disimpan sekali di `extraction_jobs.meta.screening.passages`, soal merujuk `passage_id`;
   - setiap kandidat: grup section, bukti, review flags, confidence dari bukti (bukan angka tetap);
   - konflik heading vs instruksi/bacaan tidak pernah diubah diam-diam: selalu ada flag untuk ditinjau.
3. 聴解: soal di section listening `requires_audio`, nomor track tercetak dicatat. Audio TIDAK dipasangkan otomatis.
   Admin memilih audio paket + rentang segmen transkrip di layar review; disimpan ke `questions.audio_asset_id`,
   `audio_start_ms`, `audio_end_ms` (kolom yang sudah ada, tanpa menyalin file audio).
4. Kunci jawaban yang tidak ada di dokumen tetap kosong (`no_answer_key`), tidak ditebak.

## Publish gate (Content Studio)

- `pages` (blocking): halaman gagal/tidak diproses harus dibaca ulang atau di-acknowledge admin (dengan alasan, tercatat
  di audit log).
- `listening_audio` (blocking): paket dengan soal 聴解 tanpa file audio, atau soal 聴解 tersimpan tanpa audio.
- `screening` (informasi): jumlah soal yang masih punya flag.

## Endpoint baru (admin)

- `POST /api/v1/imports/jobs/{id}/rescreen` jalankan ulang pass 2 (idempotent).
- `POST /api/v1/imports/jobs/{id}/reprocess` `{scope: failed|scans}` baca ulang halaman di job yang sama (OCR di AI
  Worker). Kandidat pending dari halaman itu diganti, yang sudah disimpan/ditolak tetap. Dipakai untuk import lama agar
  garis bawah terdeteksi.
- `POST /api/v1/imports/jobs/{id}/acknowledge-pages` `{pages, note}`.
- `GET /api/v1/imports/jobs/{id}/audio` audio paket + URL putar bertanda tangan + transcript segments.

## Dampak resource

Deteksi garis bawah memakai Pillow pada gambar yang sudah dirender untuk OCR: kurang dari 1 detik per halaman, tanpa
model atau unduhan baru. PDF digital dirender sekali per halaman pada 150 DPI.

## Batasan

- Garis bawah satu huruf yang lebih pendek dari lebar huruf bisa terlewat: soal 漢字読み/表記/言い換え tanpa garis bawah
  ditandai `underline_missing` sehingga admin mengisinya.
- Teks vertikal dan tata letak dua kolom belum dipetakan khusus.
- Relasi audio-soal selalu dikonfirmasi admin.

## Rollback

`manabi-deploy.sh rollback`. Tidak ada migrasi, data screening hanya di JSONB yang sudah ada.
