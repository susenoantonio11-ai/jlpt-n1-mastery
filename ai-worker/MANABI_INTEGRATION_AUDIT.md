# MANABI Integration Audit: pembagian tugas Hostinger, Vercel/Neon, dan Awan

Dokumen ini adalah deliverable Fase 0 dari `kit-referensi/prompts/CLAUDE_CODE_MASTER_PROMPT.md` (audit dulu, belum coding). Isinya mencocokkan starter kit di folder ini dengan kondisi MANABI yang sebenarnya di produksi dan PR 67 (fitur transkripsi yang sudah dibangun tetapi worker-nya belum terpasang).

Tanggal audit: 15 Desember 2026. Status: **disetujui antonio (push + callback) dan sudah diimplementasikan**. Panduan deploy: [`README.md`](README.md).

## 1. Temuan paling penting

Kit ini mengasumsikan **Hostinger menjalankan aplikasi utama** (frontend, backend, database, penyimpanan media). Di MANABI asumsi itu tidak benar.

| Peran menurut kit | Yang sebenarnya menjalankan di MANABI | Bukti |
|---|---|---|
| Frontend dan UI | Vercel, project `jlpt-n1-mastery` (Next.js 16) | `docs/04-deployment.md`, domain `manabi.nexstudio.id` mengarah ke Vercel lewat CNAME |
| Backend, auth, API callback | Vercel Function, project `jlpt-n1-api` (FastAPI, region sin1, maks 300 dtk) | `backend/vercel.json` |
| Database utama | Neon PostgreSQL 18, project `delicate-voice-23384150`, **paket Free** | Neon API: `subscription_type: free_v3` |
| Media Library dan penyimpanan permanen | Vercel Blob private store `jlpt-n1-uploads` | `backend/app/services/storage.py` |
| Hostinger | **Business Web Hosting** yang memegang domain `nexstudio.id`, DNS, situs utama, dan email. Tidak ada VPS | catatan proyek, hPanel |

Business Web Hosting tidak bisa menjalankan FastAPI, Python worker, atau PostgreSQL permanen. Jadi peran "Hostinger" di kit harus dibaca sebagai **"control plane MANABI" = Vercel + Neon + Vercel Blob**. Hostinger sendiri hanya dibutuhkan untuk DNS.

## 2. Pembagian tugas final yang diusulkan

### 2.1 Hostinger (Business Web Hosting + DNS nexstudio.id)

| Tugas | Catatan |
|---|---|
| Menambah satu record DNS `A ai-worker.nexstudio.id -> IP publik VPS Awan` | Hanya subdomain baru. Record root, www, MX, dan `manabi` tidak disentuh |
| Tetap menjadi pemegang domain dan email | Tidak ada perubahan |

Hostinger **tidak** menjalankan transkripsi, tidak menyimpan media, dan tidak menyimpan hasil.

### 2.2 MANABI di Vercel + Neon + Blob (pengganti "Hostinger" di kit)

| Tugas | Status |
|---|---|
| UI tab Media/Transkrip/Topik, tombol transkripsi, pilihan auto/id/ja, status, viewer, edit, ekspor | Sudah ada di PR 67 |
| Tabel `transcription_jobs`, `transcripts`, `transcript_segments`, `transcript_topics`, `topic_segments` | Sudah ada di PR 67 (migration `8390f7f05722`, belum di-merge) |
| Membuat job, idempotensi satu job aktif per media, retry, cancel | Sudah ada di PR 67 |
| **Membuat URL Blob bertanda tangan berumur pendek** untuk file media | Baru. Saat ini presign hanya ada di route Next.js `/api/media` (TTL 1 jam) |
| **Dispatch job ke Awan** `POST https://ai-worker.nexstudio.id/v1/jobs` dengan Bearer token | Baru |
| **Endpoint callback internal** untuk progress, hasil, dan gagal, dengan token terpisah | Baru |
| Menyimpan hasil secara transaksional dan idempoten | Logika `save_result` PR 67 dipakai ulang, tinggal dipanggil dari callback |
| Dispatch ulang job yang belum terkirim atau macet | Baru |

### 2.3 VPS Awan (AI worker)

| Tugas | Status |
|---|---|
| Reverse proxy HTTPS (Caddy, sertifikat otomatis) untuk `ai-worker.nexstudio.id` | Baru |
| API `POST /v1/jobs`, `GET /health` dengan Bearer token | Dari kit |
| Antrean internal Redis + Celery, concurrency 1, Redis tidak dibuka ke internet | Dari kit, dengan perbaikan di bagian 4 |
| Unduh media dari URL bertanda tangan (allowlist host Blob, HTTPS saja, batas ukuran dan waktu) | Dari kit |
| FFmpeg, Silero VAD, chunk di tengah jeda, deteksi bahasa id/ja per ~30 dtk, faster-whisper | **Pipeline PR 67** (`backend/app/worker/audio.py`, `asr.py`, `pipeline.py`), bukan versi kit |
| Segmentasi topik TextTiling + judul/ringkasan/kata kunci ekstraktif | **Pipeline PR 67** (`services/topic_segmentation.py`) |
| Mengirim progress per tahap dan hasil akhir ke callback MANABI, retry dengan backoff | Baru (gabungan kit dan PR 67) |
| Menghapus file sementara saat sukses maupun gagal | Ada di kit dan PR 67 |
| **Tidak memegang** `DATABASE_URL` Neon maupun `BLOB_READ_WRITE_TOKEN` | Berbeda dengan PR 67 |

## 3. Kenapa desain PR 67 (worker polling Neon) perlu diganti

PR 67 membuat worker mengambil job langsung dari Neon dengan `SELECT ... FOR UPDATE SKIP LOCKED` setiap `poll_seconds = 5`. Ada dua masalah:

1. **Kuota Neon Free habis dan seluruh aplikasi ikut mati.** Paket Free memberi 100 CU-jam per project per bulan, cukup untuk compute 0,25 CU selama 400 jam. Compute baru tidur setelah 5 menit tanpa query ([Neon Free plan](https://neon.com/docs/introduction/free-plan)). Polling tiap 5 detik membuat compute tidak pernah tidur, jadi sekitar 0,25 CU x 730 jam = **sekitar 182 CU-jam per bulan**, jauh di atas 100. Saat kuota habis, Neon menangguhkan compute sampai periode berikutnya dan koneksi gagal dengan SQLSTATE `53000`. Artinya login dan semua halaman MANABI ikut tidak bisa dipakai. Pemakaian sekarang (12 sampai 15 Des) baru sekitar 5,4 CU-jam, jadi masalah ini muncul justru karena worker, bukan karena trafik user.
2. **Prinsip keamanan kit**: worker tidak boleh punya akses langsung ke database. Di PR 67 worker memegang `DATABASE_URL` (walau sudah ada saran role terbatas) dan token Blob baca-tulis.

Dengan pola **push + callback** dari kit, worker yang menganggur tidak menyentuh Neon sama sekali. Neon hanya bangun saat user membuat job dan saat worker mengirim progress atau hasil.

## 4. Kelemahan kit yang perlu diperbaiki sebelum dipakai

| No | Masalah di kit | Dampak | Perbaikan |
|---|---|---|---|
| 1 | Celery `task_acks_late=True` dengan broker Redis tanpa `visibility_timeout`. Default Redis visibility timeout Celery adalah 1 jam | Job lebih dari 1 jam (video 60 sampai 120 menit di CPU) dikirim ulang ke worker padahal masih berjalan, sehingga diproses ganda | Set `broker_transport_options={"visibility_timeout": JOB_TIMEOUT_SECONDS + 600}` |
| 2 | Callback gagal mengirim `str(exc)` mentah | Error `requests` memuat URL lengkap, termasuk tanda tangan Blob, sehingga URL bertoken masuk database dan log | Petakan error ke kode aman (`DOWNLOAD_FAILED`, `MEDIA_INVALID`, `TIMEOUT`, `PROCESSING_FAILED`) dan pesan tetap |
| 3 | `condition_on_previous_text=True` | Rawan pengulangan dan halusinasi di audio panjang | Pakai pengaturan PR 67 (`False`, `hallucination_silence_threshold=2.0`) |
| 4 | Satu bahasa per file | Rekaman campuran Indonesia-Jepang salah transkripsi di sebagian besar durasi | Pakai deteksi bahasa per jendela dari PR 67 |
| 5 | Segmentasi topik membandingkan dua segmen bersebelahan dengan ambang tetap 0,48 | Segmen Whisper pendek, kemiripan antar dua segmen sangat berisik, topik cenderung terpecah berlebihan | Pakai TextTiling jendela 4 + ambang adaptif dari PR 67 |
| 6 | Tidak ada progress, cancel, dan metrik RAM/CPU | UI PR 67 tidak bisa menampilkan tahap dan tombol batal | Callback progress per tahap. Balasan callback membawa `cancel: true` bila user membatalkan |
| 7 | Container `api` mengimpor `tasks.py` yang mengimpor faster-whisper dan sentence-transformers | RAM container API naik tanpa perlu | API hanya mengirim task berdasarkan nama (`send_task`) |
| 8 | Hasil tidak memuat `original_text`, `confidence`, kata kunci, ringkasan | Tidak cocok dengan tabel PR 67 | Kontrak callback mengikuti skema PR 67 (bagian 5) |

Kode kit di `kit-referensi/worker/` dan `kit-referensi/hostinger-integration/` disimpan **apa adanya sebagai referensi**. Worker produksi akan dibangun dari pipeline PR 67 dengan lapisan API, antrean, dan callback dari kit.

## 5. Kontrak API yang diusulkan

### MANABI ke Awan

`POST https://ai-worker.nexstudio.id/v1/jobs`, header `Authorization: Bearer <WORKER_API_TOKEN>`

```json
{
  "job_id": "uuid transcription_jobs.id",
  "media_id": "uuid media_assets.id",
  "run": "1.1797292235000000",
  "requested_language": "auto | id | ja",
  "model": "small | medium",
  "enable_topics": true
}
```

Balasan `202 {"job_id", "status": "queued" | "duplicate"}`. Pasangan `job_id` + `run` yang sama tidak membuat task kedua.

Berbeda dengan kit, job **tidak membawa `media_url`**. Worker mengunduh lewat `GET https://manabi.nexstudio.id/api/worker-media?job={id}` dengan token callback, lalu diarahkan ke URL Blob bertanda tangan yang dibuat saat itu (berlaku 2 jam). Jadi URL tidak bisa kedaluwarsa selama job menunggu di antrean, dan alamat unduhan tidak pernah berasal dari isi request (tidak ada celah SSRF lewat job).

### Awan ke MANABI

Base URL tetap di environment worker `MANABI_CALLBACK_BASE=https://manabi.nexstudio.id/api/v1/internal/transcriptions`, header `Authorization: Bearer <MANABI_CALLBACK_TOKEN>` (token berbeda dari token API).

| Endpoint | Kapan | Isi | Balasan |
|---|---|---|---|
| `POST /{job_id}/progress` | Setiap ganti tahap, paling sering tiap 20 dtk | `status` (extracting/transcribing/segmenting), `progress`, `stage_message` | `{"cancel": false}` atau `true` |
| `POST /{job_id}/result` | Selesai | segmen (start, end, text, language, confidence), topik (title, summary, keywords, start, end, segment_indexes, boundary_score), metadata, metrik | 2xx hanya setelah tersimpan. Duplikat = 200 tanpa menyimpan ulang |
| `POST /{job_id}/failed` | Gagal | `error.code`, `error.message` aman, `retryable` | 200 |
| `POST /pending` | Worker baru menyala | kosong | Daftar job yang belum terkirim, worker memasukkannya ke antrean |

Ukuran hasil: transkrip 60 menit sekitar 1.000 segmen, kira-kira 150 sampai 300 KB JSON. Batas body Vercel Function 4,5 MB, jadi media 4 jam pun masih muat.

### Pemulihan bila Awan mati

- Dispatch gagal: job tetap `queued` dengan `dispatched_at` kosong. MANABI mencoba lagi saat UI menanyakan status (maks sekali per 60 dtk) dan saat worker menyala (`/pending`).
- Worker mati di tengah job: bila tidak ada progress selama `STALE_SECONDS` (15 menit), job diantrekan ulang dan dikirim lagi, maksimal 3 percobaan seperti aturan PR 67.

## 6. File yang akan disentuh setelah disetujui

Yang benar-benar diubah saat implementasi:

- Migration baru `5d2c7a91e4b3` (setelah `8390f7f05722` PR 67): kolom `dispatched_at`, `dispatch_attempts`, `last_dispatch_at` di `transcription_jobs`.
- `backend/app/services/transcription_dispatch.py` (baru): kirim job, kirim ulang, pemulihan job macet, `/pending`.
- `backend/app/api/v1/endpoints/transcriptions_internal.py` (baru): `pending`, `locate`, `file` (dev), `progress`, `result`, `failed`.
- `backend/app/schemas/transcription_worker.py` (baru): kontrak JSON kedua sisi dan kode error aman.
- `backend/app/core/config.py`: `AI_WORKER_URL`, `AI_WORKER_TOKEN`, `AI_WORKER_CALLBACK_TOKEN`.
- `frontend/src/app/api/worker-media/route.ts` (baru): SDK Python `vercel-blob` 0.6.4 tidak punya presign, jadi URL bertanda tangan dibuat di Next.js dengan `@vercel/blob` seperti `/api/media`.
- `backend/app/worker/core.py` (baru, inti pipeline tanpa `app.db`), `runner.py` memakai inti itu, `backend/app/worker/remote/` (baru: API, Celery, klien HTTPS).
- `ai-worker/docker-compose.yml`, `Caddyfile`, `.env.example`, `README.md`.
- Test `backend/tests/test_transcription_remote.py`.
- `docs/28-transcription-topic-segmentation.md` bagian 6 diberi catatan produksi.

Yang **tidak** disentuh: auth, Media Library upload, frontend PR 67 (status dan viewer tetap sama), tabel lain, fitur transkrip Gemini lama.

## 7. Yang dibutuhkan dari antonio (akun dan pembayaran)

1. Spesifikasi VPS Awan yang dibeli: jumlah vCPU, RAM, disk, OS (disarankan Ubuntu 24.04), lokasi data center, dan IP publik. Minimal yang disarankan untuk `small` int8 dengan concurrency 1: 4 vCPU, 8 GB RAM, 40 GB disk (model Whisper small sekitar 480 MB, MiniLM sekitar 470 MB, image Docker beberapa GB, ditambah file sementara).
2. Persetujuan menambah DNS `A ai-worker.nexstudio.id` di Hostinger.
3. Membuat dua token acak di VPS (`openssl rand -hex 32`) lalu memasukkannya sendiri ke `.env` VPS dan ke environment Vercel project `jlpt-n1-api` (tipe Sensitive). Token tidak dikirim lewat chat.
4. Akses SSH ke VPS dilakukan antonio sendiri. Sandbox Claude tidak bisa membuka koneksi SSH ke IP bebas, jadi perintah deploy diberikan sebagai langkah salin-tempel.

## 8. Risiko yang tetap ada

- Kecepatan dan RAM nyata faster-whisper di VPS Awan **belum diukur**. Angka waktu proses tidak boleh dijanjikan sebelum uji 5, 30, dan 60 menit.
- Akurasi (WER Indonesia, CER Jepang) dan ambang `TOPIC_*` belum dikalibrasi dengan rekaman MANABI.
- Vercel Blob Hobby punya kuota 1 GB penyimpanan. Video 250 MB per file cepat menghabiskannya. Data transfer unduhan worker juga dihitung kuota Blob.
- Bila VPS mati lama, job menumpuk di status antre. UI PR 67 sudah menampilkan peringatan bila worker tidak mengambil job.
