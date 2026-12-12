# Laporan Phase 1: Foundation

## Fitur selesai

| Fitur | Status | Catatan |
|---|---|---|
| Inisialisasi proyek (monorepo backend + frontend + docs) | Selesai | |
| Arsitektur backend FastAPI berlapis | Selesai | api, services, models, schemas, core |
| Arsitektur frontend Next.js 16 + TypeScript + Tailwind 4 + shadcn/ui | Selesai | Komponen shadcn diambil dari registry resmi (repo GitHub shadcn-ui/ui) |
| Database PostgreSQL 16 + pgvector + pg_trgm, 30 tabel, migrasi Alembic | Selesai | Semua tabel untuk Phase 2 sampai 6 sudah ada |
| Autentikasi: daftar, masuk, refresh, keluar, sesi | Selesai | Argon2id, JWT, cookie httpOnly, rotasi refresh + deteksi reuse, rate limit, audit log |
| Dashboard | Selesai | Semua widget dari spesifikasi, dihitung dari data nyata di database |
| Navigasi utama (10 menu) + layout responsif + mode terang/gelap | Selesai | Modul phase berikutnya tampil sebagai "Belum tersedia" |
| Halaman Settings | Selesai | Target harian, zona waktu, tema, furigana, tanggal ujian |
| Seed data contoh | Selesai | 18 soal orisinal, 12 pola grammar, 7 relasi, akun demo dengan riwayat sintetis |
| Docker Compose (db + backend + frontend) | Selesai | Diuji: build, migrasi otomatis, seed, e2e lulus |

## Yang belum berjalan (jujur)

- **Tidak ada pemanggilan AI di Phase 1.** Hanya interface `LLMProvider`. `AI_PROVIDER=none` dan `/health` melaporkannya.
- Modul Question Bank, Import, Practice, Mock Exam, Grammar Library, AI Tutor, Analytics, Planner belum dibangun (hanya struktur DB dan halaman status).
- Verifikasi email dan reset password belum ada.
- Rekomendasi dashboard sudah berbasis data, tetapi tombol "mulai latihan" menunggu Practice Center (Phase 5).
- UI hanya Bahasa Indonesia.

## Hasil pengujian

| Uji | Hasil |
|---|---|
| `pytest` backend | 24 lulus (streak 6, auth 11, dashboard 4, constraint 3) |
| `alembic upgrade` → `downgrade base` → `upgrade` → `alembic check` | Lulus, tidak ada selisih model dan migrasi |
| `tsc --noEmit`, `eslint`, `next build` | Lulus |
| E2E Playwright di server lokal dan di Docker Compose | Lulus: redirect ke login, validasi form, password salah, login, dashboard, dark mode, halaman placeholder, simpan settings, akses ulang setelah access token dihapus (refresh otomatis), tampilan mobile + menu, logout, daftar akun baru dengan empty state |

## Bug yang ditemukan dan diperbaiki saat pengujian

1. Email demo `@jlpt-n1.local` ditolak validator (domain khusus). Diganti `demo@example.com`.
2. Setelah access token kedaluwarsa, guard rute tidak bisa melihat refresh cookie (path dibatasi ke `/api/v1/auth`). Solusi: cookie penanda sesi `jlpt_session` tanpa rahasia.
3. Layout mobile melebar keluar layar karena grid tanpa `grid-cols-1`. Diperbaiki.
4. Prefetch RSC ikut di-redirect proxy. Proxy sekarang melewati request prefetch.

## Keterbatasan yang diketahui

- Konsol browser masih menampilkan beberapa 404 untuk request prefetch internal Next.js 16 (`?_rsc=`) setelah login/logout. Tidak memengaruhi fungsi, terjadi juga saat `partialPrefetching` dimatikan. Perlu ditelusuri lagi saat upgrade Next.js.
- Rate limit in-memory, hanya aman untuk satu instance backend.
- Indeks trigram untuk teks Jepang belum diukur efektivitasnya.
- Soal contoh ditulis oleh pengembang (bukan penutur asli) dan berstatus `needs_review`. Level JLPT pola grammar adalah perkiraan.

## Langkah berikutnya (Phase 2)

1. Endpoint CRUD soal + revisi otomatis ke `question_revisions` dalam satu transaksi.
2. Tabel Question Bank dengan pencarian, filter kategori/grammar/kesulitan/sumber, paginasi server.
3. Manual Question Builder dengan validasi (4 opsi, tepat satu benar, posisi unik).
4. Bookmark, catatan, tag, duplikasi soal.
5. Uji performa pencarian Jepang (pg_trgm vs `pg_bigm` vs kolom bacaan dari SudachiPy).
