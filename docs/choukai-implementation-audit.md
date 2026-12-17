# Audit implementasi Choukai (17 Des 2026)

Audit ini mengikuti `CLAUDE_CODE_EXECUTION_PROMPT.md`. Kondisi yang diaudit adalah main setelah PR 74, ditambah perbaikan di branch `claude/project-thread-jykopl`.

## Jalur kode

| Bagian | File / fungsi |
|---|---|
| Upload Media Library | `backend/app/api/v1/endpoints/media.py`: `upload`, `register_blob`, `patch_asset`. Ketiganya memanggil `_choukai_auto` → `choukai_service.auto_enroll` |
| Penyimpanan | adapter storage yang sudah ada (S3 Garage di VPS Awan). Satu objek master per audio, tidak ada potongan fisik per soal |
| Antrean transkripsi | `transcription_service.create_job` (idempotent per media). Worker: `backend/app/worker/jobs.py` |
| Ekstraksi audio video | `backend/app/worker/audio.py`: FFmpeg `-vn`, sudah ada di worker |
| Simpan transkrip | `worker/jobs.py: save_result`, lalu `_choukai_followup` → `choukai_service.on_transcript_ready` |
| Deteksi struktur | `backend/app/services/choukai_structure.py`: `find_markers`, `_accept_markers`, `detect_structure` |
| Materi / review | `choukai_service.create_exam`, `_apply_detection`, `patch_question`, `accept_review`, `set_keys`. UI: `frontend/src/components/choukai/choukai-detail.tsx`, `key-sheet.tsx` |
| Publish ke Question Bank | `choukai_service.publish` / `_sync_to_bank`: satu `Question` listening per soal dengan `audio_start_ms`/`audio_end_ms`, folder tujuan `question_bank_folder_id` |
| Practice Center | `backend/app/services/practice_service.py`: `availability`, `_gradable`. UI: `practice-center.tsx` (hint `listening-hint`, `finally` mereset loading) |
| Learning / Exam | `choukai-learning.tsx`, `choukai-exam.tsx`, `use-clip-player.ts` (seek ke awal klip, berhenti di akhir). Jawaban disimpan di `choukai_attempts`/`choukai_responses` |
| Import manual lama | `frontend/src/components/media/chokai-import.tsx` (`/media/chokai`): satu audio per soal. Sekarang menampilkan arahan ke alur audio utuh |

## Akar masalah pada audio asli 60:50 (materi 3ad31bdd…)

1. **Penanda Mondai ditolak.** Transkrip Whisper menggabungkan 「問題1」 dengan instruksinya dalam satu segmen, misalnya 「…問題1では まず質問を聞いてください」. `_position_score` memberi skor 0.3 ("di tengah kalimat"), dan `_accept_markers` menolak skor di bawah 0.5. Akibatnya Mondai 1, 2 dan 4 tidak terdeteksi, dan 24 catatan muncul.
2. **Efek berantai.** Karena Mondai 4 tidak diterima, nomor soal Mondai 4 terbaca sebagai lanjutan Mondai 3 (「7番 melebihi 6 soal」), dan semua soal Mondai 1–2 berstatus "Not detected".
3. **Learning Mode tanpa rentang audio dan transkrip.** Ini akibat langsung dari poin 1. Soal yang `missing` tidak punya `audio_start`/`audio_end`, sehingga tidak ada klip dan tidak ada segmen transkrip yang bisa dipetakan.
4. **Practice Center Listening 0.** Materi berstatus `needs_review`, jadi belum masuk Question Bank. Soal yang sudah masuk juga belum punya kunci, sehingga tidak bisa dinilai.

## Perbaikan di branch ini

- `choukai_structure._instruction_follows`: 「問題N」 yang langsung diikuti instruksi resmi (質問を聞いて, 話を聞いて, 問題用紙, 最もよいもの, …) di segmen yang sama atau dalam ~25 detik berikutnya diterima sebagai penanda Mondai (skor 0.9). Kata 「問題」 dalam percakapan tanpa instruksi tetap lemah.
- Video ikut pendaftaran otomatis (`auto_enroll`, `enroll_existing`). Ekstraksi audionya sudah dilakukan worker.
- Halaman import manual mengarahkan ke upload audio utuh.

## Hasil uji dengan data nyata (17 Des 2026, lokal)

Bahan: audio asli `2015_12_JLPT_N1_choukai.mp3` (60:50, sha256 `ffe4afff…0ca5`) dan transkrip asli job `cf29ff4a` (345 segmen, Whisper medium). Keduanya diekspor read-only dari VPS dan disimpan di luar repo.

| | Sebelum (produksi) | Sesudah (branch ini) |
|---|---|---|
| Mondai terdeteksi | 3 dari 5 (Mondai 1, 2, 4 ditolak) | 5 dari 5 |
| Soal terdeteksi | sebagian, banyak "Not detected" | 36 dari 36 |
| Status | needs_review, 24 catatan | ready, langsung published (1 catatan informatif) |
| Question Bank (folder audio) | 0 | 36 soal Listening, tiap soal punya `audio_start_ms`/`audio_end_ms` |

- **Ketepatan batas.** Awal setiap soal dibandingkan dengan awal ucapan pada audio asli (analisis energi). Ke-36 soal berada dalam jarak 1,4 detik dari awal ucapan, kecuali Mondai 5 soal 1 (2,7 detik sebelum ucapan, jadi tidak ada yang terpotong). Batas lalu dimajukan 1,5 detik (`lead_in_seconds`) supaya kata 「N番」 tidak terpotong.
- **Learning Mode.** Diuji di browser: Mondai 1 soal 1 mulai diputar di 3:04 dan berhenti tepat di 4:40. Mondai 2 soal 1 menampilkan transkrip lengkap, termasuk 「一番テレビでアナウンサーが…」.
- **Exam Mode.** Diuji di browser: audio diputar berurutan, soal aktif ikut berpindah, dan transkrip tersembunyi.
- **Practice Center.** Listening baru bisa dimulai setelah kunci diisi lewat Lembar kunci jawaban. Sebelum itu Practice Center menampilkan alasannya. Kunci tidak dikarang oleh sistem.

### Akar masalah tambahan yang ditemukan saat uji nyata
- 「N番」 yang menempel di akhir atau tengah kalimat (「…ですか 3番会社で…」) sebelumnya diabaikan. Sekarang diterima bila nomornya tepat nomor berikutnya di Mondai itu, atau bila diikuti kalimat pembuka soal (「…が話しています」).
- Pengumuman jawaban contoh (「最も良いものは3番です」) dan instruksi 「1番2番 問題用紙に…」 sekarang tidak dianggap awal soal.
- ASR menulis 「問題2」 sebagai 「問題に」. Ini diterima hanya bila diikuti instruksi resmi. 「この問題には…」 tetap ditolak.
- Whisper memasukkan jeda menjawab ke dalam segmen. Waktu penanda di tengah segmen kini ditaksir mundur dari akhir segmen.
- Bug: setelah materi dihapus lalu dibuat ulang, satu soal Question Bank kehilangan tautannya, karena soal Choukai belum disimpan saat soal bank dibuat. Sekarang ada `flush` setelah deteksi, dan tes regresinya sudah ditambahkan.
- Panel transkrip per soal kini memuat segmen yang tumpang tindih dengan klip, tidak hanya segmen yang dimulai di dalam klip.

### Deploy dan rollback
- Tidak ada migrasi baru di perubahan ini (migrasi terakhir tetap `cf908945b4a1`, sudah di produksi).
- Deploy: merge PR ke main, lalu auto-deploy VPS berjalan bila CI hijau. Setelah itu, materi 3ad31bdd di produksi cukup ditekan "Deteksi ulang" sekali: hasil yang lengkap langsung masuk Question Bank di folder audionya.
- Rollback: revert commit merge di main. Data tidak berubah bentuknya.
