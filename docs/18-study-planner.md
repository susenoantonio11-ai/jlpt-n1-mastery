# Study Planner (Oshogatsu) per tahap

Dokumen ini mencatat apa yang sudah jalan, apa yang belum, dan apa yang dibutuhkan untuk tahap berikutnya.
Study Planner lama (Phase 6) diperluas, bukan dibuat ulang: tabel `study_plans` dan `study_plan_items` tetap dipakai.

## Tahap 1 (PR ini): halaman baru, jam sesi, draf jadwal, ekspor .ics

Tanpa migration database.

| Bagian | Isi |
| --- | --- |
| Tampilan | Tema `oshogatsu` (`public/themes/oshogatsu-background.webp` dari antonio). Di desktop gambar mulai setelah sidebar dengan lebar penuh, bagian tajam jatuh di sekitar 40% layar, 60% bawah area blur. Hero tanpa kotak di batas 40% (kaligrafi 謹賀新年 tidak tertutup), JP 学習プランナー + BrushLine, warna dan bentuk dari `.manabi-omatsuri` (Kosakata & Kanji), 4 statistik di bawah seperti Grammar Library. |
| Tab | Beranda, Rencana Belajar, Kalender (hari/minggu/bulan), Buat Jadwal, Progress, Integrasi Kalender, Pengaturan (`?tab=`). |
| Jam sesi | Disimpan sebagai preferensi rencana di `weekly_schedule` (JSONB): `jlpt_level`, `start_time`, `session_minutes`, `break_minutes`, `intensity`, `reminder_minutes`. Jam tiap sesi dihitung saat dibaca: berurutan dari jam mulai dengan jeda, review dulu, mock exam terakhir (minimal 90 menit). Dikirim sebagai datetime ber-offset zona waktu user. Rencana lama memakai default 19:00, 45 menit, jeda 10. |
| Draf | `POST /api/v1/planner/preview` mengembalikan draf tanpa menyimpan apa pun. Simpan lewat `POST /planner/plans`. Penjadwalan berbasis aturan (`method: rule_based`), bukan AI, dan UI menyatakannya. |
| Preferensi | `PATCH /api/v1/planner/plans/{id}` mengubah judul, level, jam mulai, durasi, jeda, pengingat. Semua sesi bergeser tanpa membuat ulang tugas. |
| Ringkasan | `GET /planner` menambah `timezone`, `today_items`, `summary` (streak dari jawaban, sesi selesai/terlewat, menit dari sesi selesai, target minggu ini, progres per jenis sesi, akurasi per kategori). Semua dari data nyata. |
| Ekspor | `GET /api/v1/planner/calendar.ics`: semua sesi rencana aktif mulai hari ini, UID stabil per item, VALARM sesuai pengingat, baris dilipat 75 oktet (RFC 5545). |
| Test | `tests/test_analytics_planner.py` (draf tidak tersimpan, jam tanpa tumpang tindih, PATCH menggeser jam, .ics valid, isolasi user), `e2e/study-planner.mjs` 9/9, `e2e/phase6.mjs` disesuaikan. |

Keterbatasan yang dinyatakan di UI:
- Google Calendar berstatus "Belum terhubung" dan tombolnya nonaktif. Tidak ada status palsu.
- File .ics adalah salinan sekali impor, bukan sinkron. Google Calendar bisa mengabaikan VALARM dan memakai notifikasi default kalender.
- Notifikasi dari MANABI (push browser, email, ringkasan harian/mingguan) belum ada, opsinya tidak ditampilkan.
- Belum ada busy block dari kalender luar, drag and drop, atau reschedule otomatis.

## Tahap 2: Google Calendar sungguhan (butuh antonio)

Yang harus disiapkan pemilik aplikasi (tidak bisa dilakukan dari kode):
1. Project Google Cloud, aktifkan Google Calendar API.
2. OAuth consent screen (External). Scope yang direncanakan: `https://www.googleapis.com/auth/calendar.app.created` (buat dan kelola kalender "MANABI" sendiri) dan, bila mau baca jam sibuk, `https://www.googleapis.com/auth/calendar.freebusy`. Selama status Testing, hanya test user yang didaftarkan yang bisa login dan refresh token kedaluwarsa 7 hari. Scope Calendar termasuk sensitive, jadi publikasi butuh verifikasi Google.
3. OAuth Client ID tipe Web, redirect URI `https://manabi.nexstudio.id/api/v1/google/oauth/callback`.
4. Isi `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` (kunci enkripsi refresh token) di Vercel env project `jlpt-n1-api` sendiri. Jangan dikirim lewat chat.

Yang akan dibangun: migration `google_connections` (refresh token terenkripsi), `calendar_event_mappings` (item ↔ event id, etag), endpoint connect/callback (state + PKCE), disconnect + revoke, sync manual idempotent (upsert per UID), status dari validasi token di server.

## Tahap 3: pengingat dari server (butuh keputusan)

Vercel Functions tidak punya proses yang terus jalan. Pilihan: Vercel Cron/Schedules (cek batas paket Hobby sebelum dipakai), Web Push (butuh kunci VAPID di env + service worker), email (butuh penyedia email, misalnya SMTP Hostinger yang sudah ada). Perlu migration `notification_preferences` dan `notification_jobs` (dedupe key). Sampai itu siap, pengingat terbaik adalah .ics atau event Google Calendar dari tahap 2.
