> **Catatan MANABI (15 Des 2026):** di MANABI, peran "Hostinger" dalam kit ini dijalankan oleh Vercel (frontend + FastAPI), Neon (database), dan Vercel Blob (media). Hostinger hanya memegang domain dan DNS. Baca [`MANABI_INTEGRATION_AUDIT.md`](../MANABI_INTEGRATION_AUDIT.md) untuk pembagian tugas yang berlaku. File kit di bawah disimpan apa adanya sebagai referensi.

# MANABI AI Worker — Awan VPS + Hostinger

Starter kit untuk memisahkan pemrosesan audio/video AI dari aplikasi utama MANABI.

## Arsitektur

- **Hostinger (tetap):** frontend, backend utama, autentikasi, database, Media Library, penyimpanan permanen, job status, dan UI.
- **Awan VPS (worker):** menerima job, mengambil media dari URL HTTPS sementara, mengekstrak audio dengan FFmpeg, transkripsi Faster-Whisper, segmentasi topik opsional, lalu mengirim hasil ke callback Hostinger.
- **Redis:** antrean internal di Awan; tidak diekspos ke internet.

Worker tidak memerlukan akses langsung ke database MANABI. Hostinger tetap menjadi sumber kebenaran untuk pengguna, media, job, dan hasil.

## Isi paket

- `worker/`: FastAPI + Celery + Faster-Whisper + FFmpeg + segmentasi topik.
- `deploy/`: Docker Compose, Dockerfile, konfigurasi Nginx contoh, firewall checklist.
- `hostinger-integration/`: kontrak API, contoh integrasi backend generik, skema tabel referensi, dan contoh payload.
- `prompts/CLAUDE_CODE_MASTER_PROMPT.md`: prompt utama untuk Claude Code agar memeriksa repository MANABI yang sebenarnya dan mengintegrasikan secara aman.
- `docs/`: arsitektur, pembagian tugas, deployment, keamanan, pengujian, troubleshooting.

## Penting sebelum produksi

1. Kit ini **starter implementation**, bukan integrasi otomatis ke repository MANABI. Backend MANABI belum diketahui; Claude harus terlebih dahulu memeriksa stack, struktur, auth, database, dan storage aktual.
2. Jangan mengirim password, private SSH key, token, `.env`, atau data pengguna ke Claude/chat.
3. Ganti semua secret contoh dengan nilai acak yang kuat.
4. Batasi akses worker API hanya dari Hostinger jika memungkinkan (firewall/IP allowlist/VPN).
5. Gunakan HTTPS untuk callback dan URL media sementara. Terapkan allowlist domain URL media untuk mencegah SSRF.
6. Simpan video asli dan hasil permanen di storage MANABI. Worker hanya menyimpan file sementara.
7. Backup database dan media di lokasi terpisah dari VPS utama.
8. Mulai dengan satu job aktif. Ukur RAM/CPU/waktu sebelum menaikkan concurrency.

## Jalankan lokal / di Awan

Lihat `docs/DEPLOY_AWAN_UBUNTU24.md`. Jangan jalankan perintah deployment sebelum meninjau `.env`, firewall, domain, dan callback URL.

## Rekomendasi konfigurasi awal

Untuk Awan 4 vCPU / 8 GB RAM:
- `WHISPER_MODEL=small`
- `WHISPER_COMPUTE_TYPE=int8`
- `CELERY_CONCURRENCY=1`
- `MAX_MEDIA_BYTES` disesuaikan dengan batas unggahan MANABI
- topic segmentation aktif setelah baseline transkripsi lolos uji.

Model `medium` bisa dicoba setelah benchmark RAM dan kecepatan; jangan mengasumsikan lebih cepat atau selalu lebih akurat untuk seluruh rekaman.
