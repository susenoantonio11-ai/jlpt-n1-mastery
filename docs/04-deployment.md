# Deployment JLPT N1 Mastery

Dokumen ini berisi laporan kesiapan deploy, konfigurasi produksi yang dipakai, langkah deploy, prosedur backup, dan cara memperbarui aplikasi. Ditulis 12 Desember 2026.

## 1. Ringkasan status (diperbarui 12 Desember 2026, 08:36 WIB)

| Komponen | Status | Keterangan |
|---|---|---|
| Aplikasi live | SUCCESS | https://jlpt.nexstudio.id (cadangan: https://jlpt-n1-mastery-ten.vercel.app) |
| Frontend (Vercel project `jlpt-n1-mastery`) | SUCCESS | Next.js, region Singapura (sin1) |
| Backend (Vercel project `jlpt-n1-api`) | SUCCESS | FastAPI sebagai Vercel Function, sin1. Akses langsung ditolak (403), hanya lewat frontend |
| Dokumentasi API | Dimatikan di production | Swagger tersedia saat development di `/api/docs` |
| Database (Neon, PostgreSQL 18) | SUCCESS | Region Singapura, migrasi `cffeab92e5b1` diterapkan, 31 tabel, ekstensi `vector` dan `pg_trgm` aktif |
| HTTPS | SUCCESS | Sertifikat otomatis Vercel untuk `jlpt.nexstudio.id` (CNAME di DNS Hostinger) |
| Penyimpanan file (S3) | PENDING | Belum ada fitur upload (Phase 3) |
| Integrasi AI | PENDING | Belum dibangun (Phase 3 dan 4), `AI_PROVIDER=none` |
| Backup otomatis | REQUIRES USER ACTION | Isi secret repo `PROD_DATABASE_URL` agar workflow `DB backup` aktif. Neon instant restore 6 jam sudah aktif bawaan |

### Hasil uji di URL live

| Uji | Hasil |
|---|---|
| Homepage (redirect ke /login), HTTPS di domain sendiri | SUCCESS |
| Health API + koneksi database | SUCCESS |
| Registrasi, login, logout, sesi dicabut setelah logout | SUCCESS |
| Password salah ditolak (401) | SUCCESS |
| Dashboard API dan halaman aplikasi (questions, practice, analytics, settings) | SUCCESS |
| Cookie sesi tidak terbaca JavaScript (httpOnly) | SUCCESS |
| Akses langsung ke backend tanpa rahasia proxy ditolak (403) | SUCCESS |
| IP pengunjung asli tercatat di audit log (bukan IP Vercel) | SUCCESS |
| Fitur nomor 5 sampai 21 dan 23 dari daftar uji | Tidak berlaku, fitur belum dibangun |

Pengujian membuat dua akun uji `smoke-...@example.com` di database production.

## 2. Audit proyek

Hanya Phase 1 yang sudah dibangun: autentikasi, dashboard, navigasi, pengaturan, skema database lengkap, dan halaman placeholder untuk modul lain. Modul Question Bank, Document Import, OCR, AI, Practice, Mock Exam, Analytics, Study Planner, dan AI Tutor **belum ada** (halaman placeholder saja), sehingga tidak bisa dideploy atau diuji sebagai fitur.

| No | Aspek | Temuan |
|---|---|---|
| 1 | Frontend | Next.js 16.5.1 (App Router, `proxy.ts`, `output: standalone`), React 19.3.1, Tailwind 4 |
| 2 | Backend | FastAPI 0.168.0, Uvicorn 0.56.0, SQLAlchemy 2.1, Alembic 1.20, Python 3.13 |
| 3 | Database | PostgreSQL 16 + ekstensi `vector` (pgvector) dan `pg_trgm`. 1 migrasi Alembic (skema awal) |
| 4 | AI/LLM | Hanya kerangka provider (`app/ai/providers/base.py`). Belum ada pemanggilan API |
| 5 | Upload dokumen | Belum ada endpoint upload. Tabel `documents` sudah ada di skema |
| 6 | OCR | Belum ada dependensi OCR |
| 7 | Storage file | Konfigurasi `STORAGE_BACKEND=local` saja, belum dipakai |
| 8 | Autentikasi | JWT di cookie httpOnly, refresh token berotasi (hash SHA-256 di DB), Argon2id, rate limit |
| 9 | Environment variable | Semua secret dibaca dari env. Validasi production sudah ada sebagian |
| 10 | Konfigurasi deploy | `docker-compose.yml` untuk development, Dockerfile backend dan frontend |

### Blocker dan risiko yang ditemukan, beserta perbaikannya

| Temuan | Dampak | Perbaikan |
|---|---|---|
| Rate limit memakai IP koneksi. Di balik proxy Next.js/Vercel, semua pengguna terlihat sebagai IP proxy | Satu orang salah password 10x akan mengunci login semua pengguna selama 1 menit | IP asli dibaca dari `X-Forwarded-For` (Vercel dan Caddy menimpa header ini sehingga tidak bisa dipalsukan klien). Diuji: spoof `X-Forwarded-For` tidak berpengaruh |
| Backend bisa diakses langsung di URL publiknya | Penyerang bisa melewati proxy, memalsukan IP, dan melewati rate limit | Header rahasia `X-Proxy-Secret` (PROXY_SHARED_SECRET) ditambahkan oleh `proxy.ts` di server Next.js. Backend menolak request tanpa header ini (403), kecuali health check. Nilai dari browser dibuang |
| Container backend selalu port 8000 | Render memberi port lewat env `PORT` | `scripts/start.sh` memakai `${PORT:-8000}` |
| URL Neon/Render berbentuk `postgresql://` | SQLAlchemy tidak memakai driver psycopg 3 | URL dinormalisasi otomatis ke `postgresql+psycopg://` |
| Swagger `/api/docs` terbuka di production | Peta API terbuka untuk publik | Mati otomatis di production (`ENABLE_API_DOCS` untuk mengubah) |
| `.env.example` dengan nilai kosong membuat app gagal start | Salah konfigurasi saat deploy | `env_ignore_empty=True` |
| Tidak ada batas ukuran body request | Request raksasa membebani server | Batas 512 KB untuk JSON (413). Upload Phase 3 akan punya batas sendiri |
| `X-Request-ID` dari klien langsung masuk log | Injeksi baris palsu ke log | Karakter disaring |
| Validasi production belum lengkap | Bisa deploy dengan CORS localhost atau password DB development | App menolak start bila PROXY_SHARED_SECRET kurang dari 32 karakter, CORS bukan https, atau password DB development dipakai |
| `.gitignore` belum menutup `.env.production`, dump backup, kunci | Risiko secret ter-commit | Ditambahkan |
| Header keamanan | HSTS dan Permissions-Policy belum ada | Ditambahkan di frontend dan backend (production) |

### Hasil review keamanan

| Aspek | Status |
|---|---|
| Hash password | Argon2id (pwdlib) |
| Sesi | Cookie httpOnly, Secure, SameSite=Lax. Refresh token hanya dikirim ke `/api/v1/auth`, dirotasi, deteksi reuse |
| Otorisasi | Dicek di backend setiap request. `proxy.ts` hanya redirect optimistis |
| CSRF | SameSite=Lax + cek header `Origin` untuk POST/PUT/PATCH/DELETE |
| SQL injection | Semua query lewat SQLAlchemy dengan parameter terikat |
| XSS | React escaping, tidak ada `dangerouslySetInnerHTML`. CSP belum dipasang (lihat keterbatasan) |
| Secret | Tidak ada secret di kode atau image Docker. Tidak ada variabel `NEXT_PUBLIC_` yang berisi secret |
| Rate limit | Login/register 10 per menit per IP, umum 120 per menit |
| Upload dan prompt injection | Belum relevan karena fitur belum ada. Rancangan di `docs/02-architecture.md` (konten dokumen diperlakukan sebagai data, bukan instruksi) wajib diterapkan di Phase 3 |
| Log | Hanya method, path, status, durasi. Tidak ada body, token, atau password |

## 3. Arsitektur yang dipilih

> **Pembaruan 12 Desember 2026:** Render meminta kartu kredit walau untuk paket Free, dan kartu pemilik tidak diterima. Backend karena itu dipindah ke **Vercel** (project kedua, Root Directory `backend`, FastAPI sebagai Vercel Function). Database tetap Neon (ternyata PostgreSQL 18, test backend lulus di versi ini). `render.yaml` tetap disimpan sebagai opsi. Lihat bagian 4A.

```
Browser ──HTTPS──> Vercel (Next.js, frontend + proxy /api/*)
                      │  menambah X-Proxy-Secret, menimpa X-Forwarded-For
                      ▼
                   Render (FastAPI, Docker, region Singapore)
                      │  TLS
                      ▼
                   Neon (PostgreSQL 16 + pgvector, serverless)
```

Browser hanya berbicara dengan satu domain (Vercel). Request `/api/*` diteruskan Next.js ke backend, jadi cookie berlaku tanpa CORS lintas domain dan tanpa cookie pihak ketiga.

| Layanan | Paket | Biaya | Batasan penting |
|---|---|---|---|
| Vercel | Hobby | Gratis | Hanya untuk penggunaan non-komersial |
| Render | Free (0.1 CPU, 512 MB) | Gratis | Tidur setelah 15 menit tanpa trafik, bangun sekitar 1 menit. 750 jam per bulan |
| Neon | Free | Gratis | 1 GB storage per project, compute tidur setelah 5 menit, riwayat restore 6 jam |

Upgrade yang disarankan bila aplikasi dipakai serius: Render instance 512 MB berbayar ($7 per bulan) agar backend tidak tidur. Database Render Free tidak dipilih karena dihapus setelah 30 hari.

Sumber: [Render free tier](https://render.com/docs/free), [Render pricing](https://render.com/pricing), [Neon free plan](https://neon.com/docs/introduction/free-tier), [Neon pgvector](https://neon.com/docs/extensions/pgvector), [Vercel request headers](https://vercel.com/docs/headers/request-headers), [Render Blueprint spec](https://render.com/docs/blueprint-spec).

Alternatif satu server (VPS) tersedia di `docker-compose.production.yml` dengan HTTPS otomatis dari Caddy. Opsi ini lebih cocok mulai Phase 3 karena OCR, worker, dan penyimpanan file butuh disk dan proses yang selalu hidup.

## 4A. Langkah deploy yang dipakai (Vercel frontend + Vercel backend + Neon)

| Project Vercel | Root Directory | Environment variable (Production) |
|---|---|---|
| backend (FastAPI) | `backend` | `ENVIRONMENT=production`, `COOKIE_SECURE=true`, `DATABASE_URL` (Neon pooled), `JWT_SECRET_KEY`, `PROXY_SHARED_SECRET`, `CORS_ORIGINS`, `AI_PROVIDER=none`, `DB_POOL_SIZE=2`, `DB_MAX_OVERFLOW=3` |
| frontend (Next.js) | `frontend` | `API_ORIGIN` (URL backend), `PROXY_SHARED_SECRET` (sama dengan backend) |

- `backend/vercel.json` menjalankan `alembic upgrade head` saat build **hanya** untuk deployment production, jadi preview tidak menyentuh database production.
- `backend/.python-version` memilih Python 3.13. Entrypoint `app/main.py` dideteksi otomatis.
- IP pengunjung diteruskan proxy Next.js lewat header `X-Client-IP` dan hanya dipercaya bila `X-Proxy-Secret` cocok.
- Bila URL Neon memakai pooler (`-pooler`), prepared statement psycopg dimatikan otomatis.
- Keterbatasan tambahan: rate limiter in-memory hanya berlaku per instance function, jadi perlindungan brute force lebih lemah dibanding satu server. Solusi yang disarankan: Redis (misalnya Upstash) untuk storage limiter.

## 4. Langkah deploy alternatif (Vercel + Render + Neon)

Siapkan dua secret acak (simpan di password manager, jangan dikirim lewat chat):

```bash
python3 -c "import secrets;print(secrets.token_urlsafe(48))"   # untuk PROXY_SHARED_SECRET
```

`JWT_SECRET_KEY` dibuat otomatis oleh Render.

### 4.1 Database (Neon)

1. Daftar di neon.com, buat project `jlpt-n1-mastery`, Postgres 16, region **AWS Asia Pacific (Singapore)**.
2. Salin connection string **pooled** (host berisi `-pooler`), formatnya `postgresql://user:pass@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`.
3. Tidak perlu membuat tabel manual. Ekstensi `vector` dan `pg_trgm` serta semua tabel dibuat oleh migrasi saat backend start.

### 4.2 Backend (Render)

1. Daftar di render.com dengan akun GitHub, beri akses ke repo `jlpt-n1-mastery`.
2. New > Blueprint > pilih repo. Render membaca `render.yaml` dan membuat service `jlpt-n1-api`.
3. Isi nilai yang diminta:
   - `DATABASE_URL`: connection string Neon
   - `PROXY_SHARED_SECRET`: secret yang dibuat di atas
   - `CORS_ORIGINS`: sementara isi `https://jlpt-n1-mastery.vercel.app` (diganti setelah URL Vercel pasti)
4. Tunggu deploy selesai. Cek `https://<nama-service>.onrender.com/api/v1/health` harus berisi `"database":"ok"`.
5. Cek `https://<nama-service>.onrender.com/api/v1/auth/session` harus **403** (akses langsung ditolak).

### 4.3 Frontend (Vercel)

1. Daftar di vercel.com dengan akun GitHub, Add New > Project > import repo.
2. **Root Directory: `frontend`**. Framework terdeteksi otomatis (Next.js).
3. Environment Variables (Production):
   - `API_ORIGIN` = `https://<nama-service>.onrender.com`
   - `PROXY_SHARED_SECRET` = secret yang sama dengan di Render
4. Deploy. Catat URL production, misalnya `https://jlpt-n1-mastery.vercel.app`.
5. Bila URL berbeda dari isian sementara, ubah `CORS_ORIGINS` di Render lalu redeploy backend.

### 4.4 Verifikasi live

```bash
cd e2e && npm install && npx playwright install chromium
BASE_URL=https://jlpt-n1-mastery.vercel.app npm run smoke:prod
```

Smoke test membuat satu akun uji `smoke-<waktu>@example.com` lalu menguji homepage, health, register, cookie, navigasi, logout, login ulang, dan penolakan password salah. Akun uji boleh dihapus setelahnya. Deploy baru boleh dinyatakan berhasil bila semua langkah lulus.

Catatan: request pertama setelah backend tidur bisa memakan waktu sekitar 1 menit. Buka `/api/v1/health` sekali sebelum menjalankan smoke test.

### 4.5 Akun demo

Seed demo **diblokir** di production (`scripts/seed.py` menolak `ENVIRONMENT=production`) karena password demo diketahui publik. Pengguna mendaftar sendiri.

## 5. Domain dan HTTPS

Tanpa domain sendiri, pakai URL `*.vercel.app` dan `*.onrender.com`, keduanya sudah HTTPS.

Dengan domain sendiri (misalnya `jlpt-anda.com`):

| Record | Nama | Nilai | Untuk |
|---|---|---|---|
| A | `@` | sesuai petunjuk Vercel (Settings > Domains) | Frontend |
| CNAME | `www` | `cname.vercel-dns.com` atau sesuai petunjuk Vercel | Frontend |
| CNAME | `api` (opsional) | `<nama-service>.onrender.com` | Backend, hanya bila ingin diakses langsung |

Subdomain `api` tidak wajib karena browser tidak pernah memanggil backend secara langsung. Setelah domain aktif, ubah `CORS_ORIGINS` di Render menjadi `https://jlpt-anda.com`. Vercel dan Render menerbitkan sertifikat SSL otomatis.

## 6. Opsi VPS (satu server)

```bash
cp deploy/.env.production.example .env.production   # isi DOMAIN dan semua secret
docker compose -f docker-compose.production.yml --env-file .env.production up -d --build
```

Syarat: Docker Engine dengan Compose v2, port 80 dan 443 terbuka, DNS domain sudah mengarah ke IP server. Hanya Caddy yang membuka port ke internet. Database dan backend hanya ada di jaringan internal Docker. Data tersimpan di volume `pgdata` dan `uploads`.

## 7. Backup dan pemulihan

| Cara | Kapan |
|---|---|
| Neon instant restore | Kembali ke titik waktu dalam 6 jam terakhir (paket Free). Dari dashboard Neon > Restore |
| Neon snapshot manual | 1 snapshot di paket Free. Ambil sebelum migrasi besar |
| Workflow GitHub `DB backup` | Mingguan (Senin 02:00 WIB) dan manual. Isi secret repo `PROD_DATABASE_URL`. File dump disimpan 14 hari sebagai artifact privat |
| `deploy/backup.sh` | Backup atau restore manual dari komputer sendiri (butuh `pg_dump` 16+) |

Pemulihan:

```bash
# 1. Unduh artifact dump dari tab Actions, atau pakai hasil backup.sh
# 2. Buat database kosong baru (atau branch Neon baru), JANGAN langsung menimpa production
DATABASE_URL=postgresql://...database-baru... ./deploy/backup.sh restore jlpt-YYYYMMDD-HHMM.dump
# 3. Arahkan DATABASE_URL di Render ke database hasil restore setelah dicek
```

Skrip backup dan restore sudah diuji lokal: dump dari database produksi uji berhasil direstore ke database kosong dengan versi migrasi yang sama.

## 8. Memperbarui aplikasi

1. Kerjakan di branch, buka pull request. Workflow `CI` menjalankan test backend, lint, dan build frontend.
2. Merge ke `main`. Vercel dan Render deploy otomatis dari `main`.
3. Migrasi database jalan otomatis saat backend start (`alembic upgrade head`). Untuk migrasi yang menghapus kolom atau data, ambil snapshot Neon dulu.
4. Jalankan `npm run smoke:prod` setelah deploy.
5. Rollback: Vercel > Deployments > Promote deployment sebelumnya. Render > Deploys > Rollback. Migrasi database tidak ikut mundur otomatis.

## 9. Keterbatasan yang diketahui

- Backend Render Free tidur setelah 15 menit dan butuh sekitar 1 menit untuk bangun. Request pertama bisa timeout di sisi proxy Vercel. Solusi: instance berbayar.
- CPU 0.1 di Render Free membuat hash Argon2 saat login terasa lambat (perkiraan, belum diukur di Render).
- Rate limiter memakai memori proses. Hanya akurat untuk satu instance dan satu worker. Untuk skala lebih besar, pakai Redis.
- Preview deployment Vercel punya domain berbeda sehingga POST akan ditolak cek Origin. Hanya domain production yang didukung.
- Content-Security-Policy belum dipasang karena Next.js butuh konfigurasi nonce. Direkomendasikan sebelum fitur yang menampilkan konten dokumen (Phase 3).
- Belum ada monitoring error (misalnya Sentry). Log tersedia di dashboard Render dan Vercel.
- Penyimpanan file, worker OCR, dan integrasi AI belum dikonfigurasi karena fiturnya belum ada.

## 10. Hasil pengujian (stack produksi lokal)

Diuji pada `docker-compose.production.yml` dengan HTTPS dari Caddy (sertifikat lokal), `ENVIRONMENT=production`.

| No | Uji | Hasil |
|---|---|---|
| 1 | Homepage dimuat (redirect ke /login) | SUCCESS |
| 2 | Registrasi | SUCCESS |
| 3 | Login dan logout, sesi dicabut setelah logout | SUCCESS |
| 4 | Dashboard | SUCCESS |
| 5 sampai 21 | Question Bank, upload, OCR, AI, Practice, Mock Exam, Analytics, Planner, AI Tutor | Tidak berlaku, fitur belum dibangun |
| 22 | Persistensi database setelah restart semua container | SUCCESS |
| 23 | Upload dan ambil file | Tidak berlaku, fitur belum dibangun |
| + | Redirect HTTP ke HTTPS, header HSTS, X-Frame-Options, Permissions-Policy | SUCCESS |
| + | Akses langsung ke backend tanpa rahasia proxy ditolak, header palsu dari browser dibuang | SUCCESS |
| + | Origin asing ditolak (403), password salah ditolak (401), rate limit login per IP asli (429) | SUCCESS |
| + | Error console browser dan HTTP 5xx | Tidak ada |
| + | Backend test (36), lint, type check, build frontend | SUCCESS |

Uji di URL live: PENDING sampai langkah 4 selesai.
