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
5. Isi `PGDATA_VOLUME` dengan nama volume Postgres yang sekarang dipakai:
   `docker inspect manabi-postgres --format '{{range .Mounts}}{{.Name}} {{end}}'`.
   Samakan `POSTGRES_IMAGE` dengan versi yang berjalan (`docker exec manabi-postgres postgres --version`).
   Volume ditandai `external`, jadi compose tidak akan pernah membuat volume kosong atau menghapusnya.

## 3. Cutover dari container lama

Urutan ini menjaga data. Container backup frontend (`manabi-frontend-backup-20261217`) dibiarkan sampai upload
terbukti jalan.

1. Backup dulu: `docker exec manabi-postgres pg_dump -U <user> -d <db> -Fc > /opt/manabi-backups/db/pre-cutover.dump`
   lalu cek `pg_restore --list` atas file itu.
2. Nyalakan object storage saja: `docker compose -f docker-compose.production.yml --env-file .env.production up -d garage`
3. `./deploy/garage-init.sh 60G`, salin access key yang tampil ke `.env.production` (`S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY`).
4. Hentikan container lama (`manabi-backend-new`, `manabi-frontend`, `manabi-postgres`) dengan `docker stop`.
   Jangan `docker rm -v` dan jangan hapus volume.
5. `docker compose ... up -d --build` (semua service). Postgres naik di atas volume lama.
6. Migrasi skema hanya bila ada revisi baru dan setelah backup:
   `docker compose ... run --rm backend alembic current` lalu `... alembic upgrade head`.
7. CORS bucket dan uji storage: `docker compose ... run --rm backend python -m scripts.s3_setup`.
8. Pindahkan file lama ke Garage (sumber tidak dihapus):
   `docker compose ... run --rm backend python -m scripts.migrate_storage_to_s3` (dry-run), lalu `--apply`.
   File lama di Vercel Blob butuh `BLOB_READ_WRITE_TOKEN` sementara di environment perintah ini saja.
9. Uji: login, upload audio di Media Library, putar, upload dokumen, transkripsi satu audio pendek.
10. Bila gagal: `docker compose ... down` (tanpa `-v`), `docker start` container lama. Data Postgres tetap di volume.

## 4. Backup dan pemulihan

`deploy/backup.sh` (cron harian disarankan):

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
- Update aplikasi: `git pull` (setelah perubahan lokal di-commit), `docker compose ... up -d --build`, migrasi manual.

## 6. Rekonsiliasi perubahan lokal di VPS

Perubahan yang dulu dibuat langsung di `/opt/manabi` harus masuk repo dulu sebelum `git pull`:
`git status`, `git diff > /root/manabi-vps-$(date +%F).patch`, bandingkan dengan `main`, lalu commit ke branch.
Jangan `git reset`, `git checkout -- .`, `git restore`, atau `git clean` di VPS.

## 7. Yang belum diuji di server sungguhan

Alur S3 diuji dengan server S3 tiruan (moto) di test otomatis dan e2e browser. Perilaku khusus Garage (form POST,
CORS bucket, perintah `garage-init.sh`) baru terverifikasi saat deploy pertama di VPS.
