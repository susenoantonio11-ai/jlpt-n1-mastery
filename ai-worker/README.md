# MANABI AI Worker di VPS Awan

> **Desember 2026:** worker sekarang berjalan di stack yang sama dengan seluruh MANABI di VPS Awan
> (`docker-compose.production.yml` di root repo, service `worker-api` dan `worker`). File sumber diambil dari
> object storage Garage lewat URL bertanda tangan, bukan Vercel Blob, dan API worker tidak lagi dibuka ke internet
> (backend memanggil `http://worker-api:8000`). Panduan yang berlaku: [docs/29](../docs/29-vps-awan-production.md).
> Langkah di bawah (Caddy dan compose terpisah, Vercel, Neon) adalah riwayat dan tidak dipakai lagi.

Worker transkripsi Media Library (faster-whisper + segmentasi topik) dengan pola **push + callback**. Pembagian tugas dan alasannya ada di [`MANABI_INTEGRATION_AUDIT.md`](MANABI_INTEGRATION_AUDIT.md). Starter kit asli antonio disimpan apa adanya di [`kit-referensi/`](kit-referensi/).

## Pembagian tugas

| Tempat | Tugas |
|---|---|
| Hostinger | DNS saja: `A ai-worker.nexstudio.id -> 217.217.46.230` (sudah dibuat 15 Des 2026) |
| Vercel `jlpt-n1-api` (FastAPI) + Neon | Membuat job, mengirim job ke worker, menerima progress dan hasil di `/api/v1/internal/transcriptions/*`, menyimpan ke 5 tabel transkripsi |
| Vercel `jlpt-n1-mastery` (Next.js) | UI, dan route `/api/worker-media` yang memberi worker URL Blob bertanda tangan (berlaku 2 jam) saat mengunduh |
| VPS Awan (4 vCPU, 8 GB, 100 GB) | Caddy (HTTPS), API worker, Redis, Celery worker: unduh, FFmpeg, Silero VAD, faster-whisper, segmentasi topik, kirim hasil |

Worker **tidak** memegang `DATABASE_URL` maupun token Blob. Saat tidak ada job, worker tidak menghubungi MANABI sama sekali, sehingga compute Neon Free tetap bisa tidur.

```
Browser ── POST /api/v1/media/transcriptions ──► FastAPI (Vercel) ── simpan job ──► Neon
                                                    │
                                                    └─ POST https://ai-worker.nexstudio.id/v1/jobs (Bearer AI_WORKER_TOKEN)
                                                                │
VPS Awan: Caddy ─► API ─► Redis ─► Celery (satu job sekaligus)  ▼
   1. POST /internal/transcriptions/{id}/progress   (mulai, lalu tiap tahap, balasan bisa berisi cancel)
   2. GET  manabi.nexstudio.id/api/worker-media?job={id} ─► 302 ke URL Blob bertanda tangan ─► unduh
   3. FFmpeg 16 kHz mono ─► VAD + chunk ─► faster-whisper ─► embedding MiniLM ─► topik
   4. POST /internal/transcriptions/{id}/result     (atau /failed dengan kode error aman)
   5. POST /internal/transcriptions/pending         (ambil job yang tertunda, lalu tidur)
   Semua callback memakai Bearer MANABI_CALLBACK_TOKEN (token berbeda dari token job)
```

## Langkah deploy (dijalankan antonio di VPS)

Jangan kirim password, private key, atau isi `.env` ke chat.

### 1. Masuk dan siapkan server

```bash
ssh -p 20224 root@217.217.46.230
apt update && apt upgrade -y
apt install -y ca-certificates curl git ufw
```

### 2. Firewall

**Penting:** SSH VPS ini memakai port **20224**, bukan 22. Izinkan port itu lebih dulu, kalau tidak kamu akan terkunci di luar.

```bash
ufw allow 20224/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw status verbose        # pastikan 20224 ada di daftar
ufw enable
```

Port 80 dipakai Let's Encrypt untuk membuat sertifikat HTTPS. Redis dan API worker tidak dibuka.

### 3. Docker

Ikuti panduan resmi [docs.docker.com/engine/install/ubuntu](https://docs.docker.com/engine/install/ubuntu/), atau versi singkat:

```bash
curl -fsSL https://get.docker.com | sh
docker run --rm hello-world
docker compose version
```

### 4. Ambil kode

Repo bersifat private. Buat deploy key read-only:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/manabi_deploy -N ""
cat ~/.ssh/manabi_deploy.pub
```

Tempel isi `.pub` di GitHub: repo `jlpt-n1-mastery` > Settings > Deploy keys > Add deploy key (jangan centang write access). Lalu:

```bash
GIT_SSH_COMMAND="ssh -i ~/.ssh/manabi_deploy" git clone git@github.com:susenoantonio11-ai/jlpt-n1-mastery.git /opt/manabi
cd /opt/manabi
git config core.sshCommand "ssh -i ~/.ssh/manabi_deploy"
```

Sebelum PR transkripsi di-merge, pakai branch PR-nya: `git checkout claude/project-thread-mxydhq`.

### 5. Buat token dan isi `.env`

```bash
cd /opt/manabi/ai-worker
cp .env.example .env
openssl rand -hex 32     # salin hasil ke WORKER_API_TOKEN
openssl rand -hex 32     # salin hasil ke MANABI_CALLBACK_TOKEN (harus berbeda)
nano .env
chmod 600 .env
```

### 6. Isi environment Vercel (project `jlpt-n1-api`)

Di Vercel > `jlpt-n1-api` > Settings > Environment Variables (Production, tipe **Sensitive**):

| Nama | Nilai |
|---|---|
| `AI_WORKER_URL` | `https://ai-worker.nexstudio.id` |
| `AI_WORKER_TOKEN` | sama dengan `WORKER_API_TOKEN` di VPS |
| `AI_WORKER_CALLBACK_TOKEN` | sama dengan `MANABI_CALLBACK_TOKEN` di VPS |

Lalu redeploy `jlpt-n1-api`. Selama tiga variabel ini kosong, MANABI tidak mengirim job ke mana pun dan endpoint internal menjawab 404.

### 7. Jalankan

```bash
cd /opt/manabi/ai-worker
docker compose --env-file .env up -d --build     # build pertama 10 sampai 20 menit (torch CPU, faster-whisper)
docker compose ps
docker compose logs -f worker
curl -fsS https://ai-worker.nexstudio.id/health   # {"status":"ok","queue":"ok"}
```

Job pertama mengunduh model Whisper `small` (sekitar 480 MB) dan MiniLM (sekitar 470 MB) ke volume `models`. Job berikutnya memakai cache.

### 8. Uji

1. Buka Media Library di manabi.nexstudio.id, unggah audio 2 sampai 5 menit, tekan transkripsi.
2. Status di UI harus berubah: menunggu worker, ekstraksi, transkripsi, segmentasi, selesai.
3. `docker compose logs worker` menampilkan waktu tiap tahap. Metrik lengkap (RAM puncak, CPU, `realtime_factor`) tersimpan di kolom `metrics` job.
4. Setelah itu uji 30 dan 60 menit, satu per satu.

## Operasional

| Kebutuhan | Perintah |
|---|---|
| Update kode | `cd /opt/manabi && git pull && cd ai-worker && docker compose --env-file .env up -d --build` |
| Rollback | `git checkout <commit sebelumnya>` lalu perintah build yang sama |
| Log | `docker compose logs -f worker` (isi transkrip dan URL bertanda tangan tidak pernah dicatat) |
| Restart | `docker compose restart worker`. Job yang sedang jalan dilaporkan `WORKER_SHUTDOWN` dan diantrekan ulang |
| Ganti token | ubah `.env` dan env Vercel bersamaan, `docker compose up -d`, redeploy `jlpt-n1-api` |
| Disk | `docker system df`. File sementara job dihapus setelah selesai atau gagal, sisa lebih dari 6 jam disapu otomatis |

## Pemulihan otomatis

- Worker mati saat job dibuat: job tetap antre. MANABI mengirim ulang saat UI menanyakan status (paling sering sekali per menit), dan worker meminta job tertunda setiap kali menyala.
- Worker mati di tengah job: job yatim dikirim ulang saat worker menyala lagi. Job tanpa progress lebih dari 15 menit diantrekan ulang. Maksimal 3 percobaan.
- Kiriman ganda dari MANABI diabaikan worker (kunci Redis per `job_id` dan `run`). Callback dari percobaan lama ditolak MANABI (409).
- Gagal sementara (unduhan, error tak terduga) dicoba ulang otomatis setelah 1, 2, lalu 4 menit. File rusak, terlalu besar, atau terlalu panjang langsung ditandai gagal dengan pesan yang jelas.

## Batasan yang perlu diketahui

- Kecepatan dan RAM nyata faster-whisper di VPS ini belum diukur. Jangan menjanjikan waktu proses sebelum uji 5, 30, dan 60 menit.
- Ambang segmentasi topik (`TOPIC_*`) dan akurasi (WER Indonesia, CER Jepang) belum dikalibrasi dengan rekaman MANABI.
- Vercel Blob Hobby: penyimpanan 1 GB. Unduhan worker ikut dihitung transfer Blob.

## Development lokal

Mode database (tanpa VPS) tetap tersedia untuk development: `python -m app.worker` dari `backend/` dengan `AI_WORKER_URL` kosong. Lihat `docs/28-transcription-topic-segmentation.md`.
