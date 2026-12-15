# Arsitektur dan pembagian tanggung jawab

## Prinsip
Hostinger adalah control plane dan source of truth. Awan adalah stateless/bounded compute worker.

## Sequence

1. User upload video ke Media Library Hostinger.
2. Backend menyimpan metadata dan membuat `transcription_jobs`.
3. Backend membuat URL download HTTPS sementara dari storage.
4. Backend memanggil `POST /v1/jobs` di Awan dengan job_id, media_url, language.
5. Awan memasukkan job ke Celery/Redis.
6. Worker download media dengan host allowlist, memvalidasi file, mengekstrak audio.
7. Faster-Whisper menghasilkan segmen bertimestamp.
8. Segmenter membentuk topik.
9. Worker POST hasil ke callback Hostinger yang telah dikonfigurasi.
10. Hostinger memvalidasi callback, menyimpan hasil secara transaksional, mengubah status.
11. Worker menghapus file sementara.

## Hostinger responsibilities
- UI, backend, auth, user permissions.
- Database utama.
- Media Library dan permanent storage.
- Job creation/status/idempotency.
- Callback endpoint dan persistence.
- User-facing transcript/topic viewer.

## Awan responsibilities
- Worker API, queue, media download.
- FFmpeg/ffprobe.
- Faster-Whisper, VAD/segmentation.
- Callback delivery.
- Temporary files cleanup and health monitoring.

## Network
- HTTPS Awan API.
- Redis hanya dalam Docker network internal.
- Hostinger tidak membuka akses database ke Awan.
- Media URLs signed dan berumur pendek.
- Firewall Awan sebaiknya mengizinkan SSH dari IP admin dan API dari IP Hostinger; jika IP tidak tetap, gunakan VPN/private tunnel atau autentikasi kuat + rate limit.
