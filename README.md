# MANABI

Platform belajar dan persiapan ujian JLPT N1 berbasis AI. Alur utama yang dituju:
**UPLOAD → EXTRACT → ORGANIZE → UNDERSTAND → PRACTICE → EVALUATE → IMPROVE**.

Status: fitur Phase 1 sampai 8 berjalan (lihat `docs/03` sampai `docs/28`). Produksi pindah ke **VPS Awan**:
frontend, backend, PostgreSQL, object storage S3 (Garage), Redis, dan AI worker di satu server. Lihat
[docs/29-vps-awan-production.md](docs/29-vps-awan-production.md).

| Dokumen | Isi |
|---|---|
| [docs/01-requirements-analysis.md](docs/01-requirements-analysis.md) | Celah kebutuhan, keputusan teknis, asumsi, risiko |
| [docs/02-architecture.md](docs/02-architecture.md) | Arsitektur, navigasi, ERD, API, pipeline AI, struktur folder, strategi uji |
| [docs/03-phase-1-report.md](docs/03-phase-1-report.md) | Fitur selesai, hasil uji, keterbatasan, langkah berikutnya |
| [docs/04-deployment.md](docs/04-deployment.md) | Review keamanan dan riwayat deploy lama (Vercel + Neon, masa transisi) |
| [docs/29-vps-awan-production.md](docs/29-vps-awan-production.md) | Produksi VPS Awan: arsitektur, alur file S3, cutover, backup, operasional |

## Teknologi

- Frontend: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui (Radix), Recharts, Zod
- Backend: Python 3.13, FastAPI, SQLAlchemy 2, Alembic, Pydantic 2, PyJWT, pwdlib (Argon2id), slowapi
- Database: PostgreSQL 16 + pgvector + pg_trgm (hanya metadata)
- File user: object storage S3-compatible (Garage) dengan upload langsung bertanda tangan dan URL unduh berumur pendek
- Antrean: Redis + Celery untuk AI worker (faster-whisper)
- Deploy: Docker Compose di VPS Awan (`docker-compose.production.yml` + Caddy). Lihat [docs/29-vps-awan-production.md](docs/29-vps-awan-production.md)

## Menjalankan dengan Docker (paling mudah)

Prasyarat: Docker Desktop / Docker Engine dengan Compose v2.

```bash
cp backend/.env.example backend/.env      # opsional, nilai default sudah cukup untuk lokal
docker compose up -d --build
docker compose exec backend python -m scripts.seed   # data contoh + akun demo
```

Buka http://localhost:3000 lalu masuk dengan `demo@example.com` / `DemoPass123!`
(akun demo, riwayat belajarnya sintetis). Atau daftar akun baru.

Dokumentasi API interaktif: http://localhost:8000/api/docs

## Menjalankan tanpa Docker (development)

Prasyarat: Python 3.12+, Node.js 20.9+ (diuji di Node 22), PostgreSQL 16 dengan ekstensi `vector` (pgvector) dan `pg_trgm`.

### 1. Database

```sql
CREATE USER jlpt WITH PASSWORD 'jlpt_dev_password' CREATEDB;
CREATE DATABASE jlpt_n1 OWNER jlpt;
CREATE DATABASE jlpt_n1_test OWNER jlpt;   -- untuk pytest
-- Jalankan sebagai superuser di KEDUA database:
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

### 2. Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env
alembic upgrade head
python -m scripts.seed
uvicorn app.main:app --reload --port 8000
```

### 3. Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev            # http://localhost:3000
```

## Pengujian

```bash
# Backend (memakai database jlpt_n1_test, dibuat ulang otomatis)
cd backend && pytest -q

# Frontend
cd frontend && npx tsc --noEmit && npm run lint && npm run build

# End-to-end (aplikasi harus sudah berjalan dan sudah di-seed)
cd e2e && npm install && CHROME_PATH="/path/ke/chrome" npm run smoke
```

## Konfigurasi environment

Semua variabel ada di [backend/.env.example](backend/.env.example) dan [frontend/.env.example](frontend/.env.example). Tidak ada kredensial yang di-hardcode.

| Variabel | Wajib di production | Keterangan |
|---|---|---|
| `DATABASE_URL` | ya | URL SQLAlchemy (`postgresql+psycopg://...`) |
| `JWT_SECRET_KEY` | ya | Minimal 32 karakter acak. App menolak start di production bila masih default |
| `COOKIE_SECURE` | ya (`true`) | App menolak start di production bila `false` |
| `CORS_ORIGINS` | ya | Origin frontend, format JSON list |
| `AI_PROVIDER`, `AI_MODEL`, `ANTHROPIC_API_KEY` | Phase 3+ | `AI_PROVIDER=none` di Phase 1 |
| `API_ORIGIN` (frontend) | ya | Alamat backend untuk rewrite `/api/*`. Dibaca saat **build** |

## Deployment production (ringkas)

1. Siapkan PostgreSQL 16 terkelola dengan pgvector (mis. layanan cloud yang mendukung ekstensi `vector`).
2. Build image `backend` dan `frontend` (Dockerfile tersedia, keduanya berjalan sebagai user non-root). Frontend memakai output `standalone` Next.js.
3. Set `ENVIRONMENT=production`, `JWT_SECRET_KEY` acak, `COOKIE_SECURE=true`, `CORS_ORIGINS` ke domain asli.
4. Pasang reverse proxy HTTPS (Caddy, Nginx, atau load balancer cloud) di depan frontend. Backend tidak perlu diekspos publik bila semua trafik lewat rewrite Next.js.
5. Migrasi berjalan otomatis saat container backend start (`alembic upgrade head`).
6. **Backup:** `pg_dump` harian ke object storage + WAL archiving untuk point-in-time recovery, dan versioning pada bucket file upload. Uji restore secara berkala.
7. Bila backend lebih dari satu instance: pindahkan rate limit ke Redis.
8. Jangan jalankan `scripts/seed.py` di production (script menolak bila `ENVIRONMENT=production`).

## Keamanan yang sudah diterapkan

- Password Argon2id, pesan login seragam + dummy hash (mitigasi enumerasi user)
- Access token 15 menit, refresh token 7 hari disimpan sebagai hash SHA-256, dirotasi, pemakaian ulang mencabut semua sesi
- Cookie httpOnly + SameSite=Lax, penolakan request dari origin asing
- Rate limit login/daftar, validasi input Pydantic + Zod, header keamanan, error tanpa stack trace
- Audit log untuk operasi autentikasi dan perubahan setting
- Guard redirect `?next=` hanya menerima path internal

## Roadmap

| Phase | Cakupan | Status |
|---|---|---|
| 1 | Foundation: arsitektur, DB, auth, dashboard, navigasi | Selesai |
| 2 | Question Bank, Manual Question Builder, CRUD, filter, bookmark | Berikutnya |
| 3 | Upload dokumen, PDF parsing, OCR, ekstraksi AI, verifikasi manusia | |
| 4 | Furigana, terjemahan, grammar, penjelasan jawaban, AI Tutor, Grammar Library | |
| 5 | Practice Center, mock exam, review jawaban | |
| 6 | Analytics, grammar mastery, spaced repetition, Study Planner | |

## Hak cipta dan konten

- User wajib memiliki hak untuk mengunggah dan memakai materi. Konten disimpan per user dan tidak dipublikasikan.
- Soal contoh di `backend/app/seed/sample_content.py` ditulis khusus untuk proyek ini dan berstatus "perlu ditinjau".
- Skor latihan dan mock exam adalah **estimasi**, bukan skor resmi JLPT.
