# 29. Produksi di VPS Awan: semua komponen di satu server

Status: Desember 2026. Dokumen ini menggantikan bagian Vercel, Render, dan Neon di `docs/04-deployment.md` dan
alur Vercel Blob di `ai-worker/README.md`. Vercel dan Neon dihentikan bertahap.

## 1. Arsitektur

| Komponen | Container | Catatan |
|---|---|---|
| Reverse proxy + HTTPS | `caddy` | Satu-satunya yang membuka port 80/443. Dua host: `DOMAIN` (aplikasi) dan `FILES_DOMAIN` (file) |
| Frontend | `frontend` (Next.js standalone) | Hanya UI dan proxy `/api/*` ke backend |
| Backend | `backend` (FastAPI) | Auth, logika, metadata, URL bertanda tangan. `RUN_MIGRATIONS=false` |
| Database | `db` (PostgreSQL + pgvector) | Hanya metadata. Volume lama dipakai ulang (`PGDATA_VOLUME`, external) |
| Object storage | `garage` (Garage, S3-compatible) | SEMUA file user: audio, video, PDF, Word, gambar, potongan gambar soal |
| Antrean | `redis` | Antrean Celery worker (DB 0) dan storage rate limiter (DB 1) |
| AI worker | `worker-api`, `worker` | faster-whisper + segmentasi topik. Tidak dibuka ke internet |

Syarat object storage: harus mendukung form POST bertanda tangan (PostObject). Garage mendukung. Cloudflare R2
yang dipakai sementara di VPS TIDAK mendukung PostObject, jadi kode ini jangan dideploy dengan R2: pindah ke
Garage dulu (bagian 3).

Kenapa Garage, bukan MinIO: repositori MinIO edisi komunitas sudah diarsipkan dan tidak lagi menerbitkan image
resmi, sehingga tidak ada patch keamanan. Garage ringan (cocok untuk 1 node), mendukung API S3 termasuk form
POST bertanda tangan dan CORS bucket.

### Alur file

1. Browser meminta `POST /api/v1/uploads/presign` (wajib login). Backend mengecek ekstensi dan ukuran, lalu
   membuat form POST bertanda tangan untuk SATU key di `media/{user_id}/` atau `uploads/{user_id}/`. Tipe konten,
   batas ukuran, dan key dikunci di policy, berlaku 30 menit.
2. Browser mengirim file langsung ke `https://FILES_DOMAIN/...` (Garage). File tidak lewat backend, jadi RAM
   backend aman walau video 250 MB.
3. Browser mendaftarkan key ke `POST /media/assets/blob` atau `/imports/documents/blob`. Backend mengecek pemilik
   path, ukuran (HEAD), tipe, dan magic bytes (range GET 64 byte). File yang tidak lolos langsung dihapus.
4. Memutar atau membuka file: `/api/media?id=...` (route Next.js) meminta backend memeriksa hak akses, backend
   membuat URL GET bertanda tangan 15 menit, browser dialihkan ke URL itu (Range/seek audio didukung).
5. Worker: `GET /api/worker-media?job=...` dengan token worker, backend cek status job, lalu redirect ke URL
   bertanda tangan. Worker hanya menerima redirect ke `FILES_DOMAIN` (HTTPS, alamat publik). Worker tidak
   memegang kredensial S3 maupun `DATABASE_URL`.

Bucket selalu private. Tanpa tanda tangan dari backend, Garage menolak semua request.

## 2. Persiapan satu kali

1. DNS: A record `manabi.nexstudio.id` dan `files.manabi.nexstudio.id` ke IP VPS Awan.
2. Firewall: hanya 80, 443, dan port SSH (20224).
3. Ambil kode di `/opt/manabi` (lihat bagian rekonsiliasi di bawah bila ada perubahan lokal).
4. `cp deploy/.env.production.example .env.production`, isi semua nilai langsung di VPS. Secret dibuat dengan
   `openssl rand -hex 32`, masing-masing berbeda.
5. Isi `PGDATA_VOLUME` dengan nama volume Postgres yang sekarang dipakai (`manabi_postgres18_data`):
   `docker inspect manabi-postgres --format '{{range .Mounts}}{{.Name}} {{end}}'`.
   dan `PGDATA_MOUNT` dengan Destination mount-nya. Samakan `POSTGRES_IMAGE` dengan versi yang berjalan
   (sekarang PostgreSQL 18, `pgvector/pgvector:pg18`). Volume ditandai `external`, jadi compose tidak pernah
   membuat volume kosong atau menghapusnya.

## 3. Cutover dari container lama

Kondisi VPS per 17 Des 2026 (hasil pemeriksaan read-only): PostgreSQL 18.7 di `manabi-postgres` (volume
`manabi_postgres18_data`, sudah lepas dari Neon), backend `manabi-backend-new` dengan `STORAGE_BACKEND=s3` yang
masih mengarah ke **Cloudflare R2** (bukan VPS), Caddy terpisah untuk `manabi.nexstudio.id` dan domain worker,
stack `ai-worker` terpisah, plus container uji (`manabi-frontend-test`, `manabi-frontend-backend-test`,
`manabi-backend`). Backup sebelum cutover: `/opt/manabi-backups/db/pre-s3-2026-12-17.dump` (3,1 MB, terbaca).

Urutan ini menjaga data. Container backup (`manabi-frontend-backup-20261217`, `manabi-backend-new-backup-20261217`)
dibiarkan sampai upload terbukti jalan.

1. DNS: tambah A record `files.manabi.nexstudio.id` ke `217.217.46.230`.
2. Backup baru tepat sebelum cutover:
   `docker exec manabi-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > /opt/manabi-backups/db/pre-cutover.dump`
   lalu `pg_restore --list` atas file itu.
3. Isi `.env.production` (bagian 2). Ambil Destination mount lama untuk `PGDATA_MOUNT`.
4. Nyalakan object storage saja: `docker compose -f docker-compose.production.yml --env-file .env.production up -d garage`
5. `./deploy/garage-init.sh 60G`, salin access key yang tampil ke `.env.production`.
6. Salin file dari R2 ke Garage dengan key yang sama (metadata di Postgres tidak perlu diubah karena
   `storage_backend` tetap `s3` dan key tidak berubah). Kredensial R2 dibaca dari env backend lama, tidak ditampilkan:
   ```
   docker run --rm --network manabi_default \
     -e RCLONE_CONFIG_R2_TYPE=s3 -e RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
     -e RCLONE_CONFIG_R2_ENDPOINT="$(docker exec manabi-backend-new printenv S3_ENDPOINT_URL)" \
     -e RCLONE_CONFIG_R2_ACCESS_KEY_ID="$(docker exec manabi-backend-new printenv S3_ACCESS_KEY_ID)" \
     -e RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$(docker exec manabi-backend-new printenv S3_SECRET_ACCESS_KEY)" \
     -e RCLONE_CONFIG_G_TYPE=s3 -e RCLONE_CONFIG_G_PROVIDER=Other -e RCLONE_CONFIG_G_ENDPOINT=http://garage:3900 \
     -e RCLONE_CONFIG_G_REGION=garage -e RCLONE_CONFIG_G_ACCESS_KEY_ID=... -e RCLONE_CONFIG_G_SECRET_ACCESS_KEY=... \
     rclone/rclone:1 copy "r2:$(docker exec manabi-backend-new printenv S3_BUCKET)" g:manabi-files --checksum --progress
   ```
   File lama yang masih `vercel_blob` atau `local` dipindah dengan `scripts.migrate_storage_to_s3` (langkah 10).
7. Hentikan container lama dengan `docker stop` (BUKAN `docker rm -v`, volume tidak dihapus): `caddy`,
   `manabi-frontend`, `manabi-backend-new`, `manabi-backend`, `manabi-frontend-test`,
   `manabi-frontend-backend-test`, stack `ai-worker` (api, worker, redis), lalu `manabi-postgres` paling akhir.
8. `docker compose -f docker-compose.production.yml --env-file .env.production up -d --build`. Postgres naik di
   atas volume lama. Cek: `docker compose ... exec db psql -U jlpt -d jlpt_n1 -c 'select count(*) from users'`
   harus sama dengan sebelum cutover.
9. Migrasi skema hanya bila ada revisi baru dan setelah backup:
   `docker compose ... run --rm backend alembic current`, lalu `... alembic upgrade head`.
10. `docker compose ... run --rm backend python -m scripts.s3_setup` (uji storage + CORS), lalu
    `... python -m scripts.migrate_storage_to_s3` (dry-run) dan `--apply` bila ada file lama non-s3.
11. Uji: login, upload audio di Media Library, putar, upload dokumen, transkripsi satu audio pendek.
12. Bila gagal: `docker compose ... down` (tanpa `-v`), lalu `docker start` container lama. Data Postgres tetap di
    volume, file tetap di R2 (rclone hanya menyalin).
13. Setelah 1 sampai 2 minggu stabil: hapus container uji dan backup, cabut kredensial R2 dan Vercel Blob.

## 4. Backup dan pemulihan

`deploy/backup.sh` (cron harian disarankan). Per 17 Des 2026 sudah ada cron pg_dump harian di VPS yang
menulis ke `/opt/manabi/backups` (rotasi 14 hari). Jangan menjalankan dua backup DB sekaligus: setelah cutover,
ganti cron itu dengan `backup.sh all` (atau set `BACKUP_DIR` agar sama), supaya dump DB, mirror bucket, dan
salinan offsite dikelola satu skrip.

```
15 3 * * *  cd /opt/manabi && ./deploy/backup.sh all >> /var/log/manabi-backup.log 2>&1
0 4 * * 0   cd /opt/manabi && ./deploy/backup.sh verify $(ls -t /opt/manabi-backups/db | head -1) >> /var/log/manabi-backup.log 2>&1
```

- `db`: `pg_dump -Fc`, dicek terbaca, retensi `KEEP_DAYS` (14).
- `files`: mirror bucket inkremental (rclone) ke `$BACKUP_DIR/files`.
- `offsite`: salin keduanya ke `OFFSITE_REMOTE` (remote rclone di luar VPS). Tanpa ini, backup hilang bila VPS hilang.
- `verify`: restore ke database sementara, hitung user, lalu dihapus. Tidak menyentuh database produksi.
- `restore`: hanya ke database BARU (`RESTORE_DB`), skrip menolak menimpa database produksi.

Workflow GitHub `db-backup.yml` hanya untuk Neon (masa transisi). Postgres VPS sengaja tidak dibuka ke internet.

## 5. Operasional

- File yatim (upload tidak didaftarkan, hapus yang gagal): `python -m scripts.migrate_storage_to_s3 --orphans`
  (dry-run), `--orphans --apply --min-age-hours 24` untuk menghapus. Jalankan mingguan.
- Rate limiter memakai Redis, jadi `WEB_CONCURRENCY=2` aman.
- Log: `docker compose ... logs -f backend worker`. URL bertanda tangan tidak dicatat di log worker.
- Update aplikasi: otomatis lewat `deploy/manabi-deploy.sh` (lihat bagian 5a).

## 5a. Deploy otomatis dari Git dan rollback

`deploy/manabi-deploy.sh` berjalan di VPS (pull-based, tanpa secret di GitHub, tanpa Coolify, tidak menyentuh port
80/443). Timer systemd memanggil `check` setiap 1 menit (cek murah: `git fetch` lalu keluar bila tidak ada commit baru). Jika
`main` punya commit baru dan semua check GitHub Actions untuk commit itu hijau, skrip akan:

1. checkout commit itu di `/opt/manabi-next/src` (bukan `/opt/manabi`), build image bertag 12 karakter hash commit;
2. jika ada revisi Alembic baru: backup database ke `/opt/manabi-backups/db/pre-deploy-*.dump`, lalu migrasi;
3. mengganti `manabi-backend-prod`, menunggu health; lalu `manabi-frontend-prod`; lalu worker;
4. bila health gagal, container dikembalikan otomatis ke image sebelumnya dan deploy dibatalkan.

Pasang sekali:

```sh
install -m 755 /opt/manabi-next/src/deploy/manabi-deploy.sh /usr/local/bin/manabi-deploy.sh
cp /opt/manabi-next/src/deploy/systemd/manabi-deploy.* /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now manabi-deploy.timer
```

Perintah manual: `manabi-deploy.sh status`, `manabi-deploy.sh deploy` (sekarang), `manabi-deploy.sh rollback`
(kembali ke versi sebelumnya tanpa build). Log: `journalctl -u manabi-deploy`. Rollback tidak membatalkan migrasi
database, jadi migrasi harus kompatibel ke belakang (tambah kolom dulu, hapus belakangan).

Uji ujung ke ujung setelah deploy: `deploy/staging_smoke.py` (lihat docstring), membuat akun uji sendiri.

## 6. Catatan bug upload 422 (Desember 2026)

Penyebabnya proxy Next 16 (`src/proxy.ts`) yang memotong body request di 10 MB, sehingga field `file` hilang dan
FastAPI menjawab 422. Perbaikannya ada di `frontend/next.config.ts` (`experimental.proxyClientMaxBodySize`,
`proxyTimeout`). Dengan alur S3, upload file tidak lagi lewat Next maupun backend.

## 7. Rekonsiliasi perubahan lokal di VPS

Perubahan yang dulu dibuat langsung di `/opt/manabi` harus masuk repo dulu sebelum `git pull`:
`git status`, `git diff > /root/manabi-vps-$(date +%F).patch`, bandingkan dengan `main`, lalu commit ke branch.
Jangan `git reset`, `git checkout -- .`, `git restore`, atau `git clean` di VPS.

## 8. Yang belum diuji di server sungguhan

Sudah diuji di staging VPS (17 Desember 2026, `staging.manabi.nexstudio.id`): upload form POST ke Garage, CORS
bucket, signed GET dan Range, transkripsi oleh worker, e2e browser Media Library, dan ketahanan restart. Dua temuan
langsung diperbaiki: Garage mewajibkan field `bucket` di form POST, dan route `/api/media` butuh `API_ORIGIN` saat
runtime (kini dibawa image frontend). Yang belum: segmentasi topik dengan audio di atas 3 menit.
