# MASTER PROMPT — Claude Code: Integrasi MANABI dengan Awan AI Worker

Anda bertindak sebagai senior software architect dan engineer. Tugas Anda adalah mengintegrasikan AI Worker Awan ke aplikasi MANABI yang sudah ada, tanpa merusak fitur produksi.

## Konteks tujuan

MANABI adalah aplikasi pembelajaran bahasa Jepang dengan Media Library. Fitur yang akan dibuat:
- unggah video/audio melalui MANABI;
- transkripsi audio menjadi teks dengan timestamp;
- dukungan bahasa Indonesia dan Jepang (auto-detect atau bahasa yang dipilih pengguna);
- segmentasi transkrip berdasarkan perubahan topik/konteks, bukan interval waktu tetap;
- hasil disimpan di sistem MANABI dan ditampilkan pada UI;
- pemrosesan berjalan asynchronous karena video dapat berdurasi panjang.

## Pembagian server yang tidak boleh diubah tanpa persetujuan

### Hostinger = aplikasi utama
Tetap bertanggung jawab atas:
- frontend dan seluruh UI MANABI;
- backend, autentikasi, otorisasi dan akun;
- database utama;
- Media Library dan penyimpanan permanen video/audio;
- pembuatan job, status, retry policy dan audit log;
- penyimpanan permanen transkrip, segmen, timestamp, error;
- API callback yang menerima hasil worker.

### Awan VPS = AI worker
Hanya bertanggung jawab atas:
- menerima job yang telah diotorisasi;
- mengambil media dari HTTPS presigned/temporary URL;
- memvalidasi ukuran/tipe file;
- ekstraksi audio via FFmpeg;
- VAD opsional;
- transkripsi via Faster-Whisper;
- segmentasi topik;
- mengirim hasil ke callback Hostinger;
- menghapus file sementara setelah selesai/gagal sesuai kebijakan.

Jangan pindahkan database, login, frontend, atau Media Library permanen ke Awan. Jangan memberi worker akses langsung ke database Hostinger.

## WAJIB: fase inspeksi sebelum coding

1. Periksa seluruh repository dan identifikasi:
   - bahasa/backend/framework dan versinya;
   - frontend framework;
   - struktur folder;
   - mekanisme login, middleware, roles/permissions;
   - database/ORM/migrations;
   - storage Media Library (local/S3-compatible/layanan lain);
   - pola API, queue/job yang sudah ada;
   - standar coding, testing, deployment dan logging.
2. Baca README, env example, dokumentasi, dan konfigurasi deployment.
3. Jangan membaca atau menampilkan secret dari `.env`, credential, private key, token, atau file sensitif. Laporkan nama variabel saja.
4. Jangan mengasumsikan Laravel/Node/PHP/Python sebelum menemukan bukti di repository.
5. Buat laporan singkat `MANABI_INTEGRATION_AUDIT.md` berisi temuan, file yang akan disentuh, risiko, dan rencana integrasi.
6. Jika ada sistem queue/storage/API yang sudah memadai, gunakan kembali. Jangan menambahkan Redis/Celery di Hostinger tanpa kebutuhan nyata.
7. **Berhenti dan minta persetujuan sebelum mengubah file produksi** setelah menyampaikan audit dan rencana.

## Kontrak komunikasi

Worker API:
- `POST /v1/jobs` — menerima job dari Hostinger, authenticated Bearer token.
- `GET /health` — health check tanpa detail sensitif.
- Worker mengambil media dari `media_url` HTTPS sementara.
- Callback dikirim ke `MANABI_CALLBACK_URL` yang dikonfigurasi di worker, bukan URL bebas dari request.
- Worker mengirim `job_id`, `status`, `language`, `duration_seconds`, `segments`, `topics`, dan error terstruktur.
- Hostinger memvalidasi signature/token callback, memastikan job memang ada, dan memastikan job belum selesai (idempotency).

Jangan mengizinkan request memilih callback URL arbitrer. Batasi host media dengan `MEDIA_ALLOWED_HOSTS` untuk mengurangi SSRF. Tolak localhost, private IP, link-local, metadata IP, dan skema selain HTTPS kecuali lingkungan development lokal yang secara eksplisit diaktifkan.

## Desain job dan data

Job minimal:
- UUID job_id;
- media_id internal MANABI;
- requested_language: `id`, `ja`, atau `auto`;
- status: queued, processing, completed, failed;
- created_at, started_at, completed_at;
- error_code dan error_message yang aman;
- worker_version/model metadata.

Segmen transkrip:
- start_seconds, end_seconds;
- text;
- language;
- optional avg_logprob/no_speech_prob;
- topic_id atau topic label.

Topik:
- topic_id;
- label ringkas;
- start_seconds, end_seconds;
- summary singkat opsional;
- urutan segmen.

Jangan membuat terjemahan otomatis. Bahasa Indonesia dan Jepang adalah bahasa transkripsi, bukan instruksi untuk menerjemahkan.

## Persyaratan AI

- Gunakan Faster-Whisper sebagai baseline.
- Default awal `small` + `int8`, concurrency satu job.
- Dukung `id`, `ja`, `auto`; validasi kode bahasa.
- Pertahankan timestamp setiap segmen.
- Segmentasi topik berbasis konteks/semantic similarity; jangan membagi setiap N menit secara mekanis.
- Sediakan konfigurasi untuk menonaktifkan segmentasi saat debugging.
- Jangan menyebut output sebagai akurasi 100%.
- Buat test fixtures untuk bahasa Indonesia dan Jepang; evaluasi CER untuk Jepang dan WER untuk Indonesia, serta pemeriksaan timestamp manual.
- Periksa lisensi model dan dependensi sebelum produksi.

## Keamanan dan reliabilitas

- Secrets hanya di environment/secret manager; `.env` tidak boleh masuk Git.
- API worker hanya bisa diakses Hostinger melalui HTTPS dan firewall allowlist/VPN bila tersedia.
- Redis internal saja, jangan expose port 6379 ke publik.
- Rate limit dan batas ukuran file.
- Timeout download dan proses.
- Validasi format dengan `ffprobe`; jangan percaya ekstensi file.
- Nama file sementara dibuat acak, jangan gunakan nama file pengguna sebagai path.
- Cegah path traversal.
- Hapus file sementara pada sukses dan gagal.
- Callback retry dengan exponential backoff; idempotent.
- Jangan log isi transkrip, URL bertoken, atau data pribadi.
- Jangan menjalankan container privileged.
- Tambahkan health check dan resource limits.
- Pastikan kegagalan worker tidak mengganggu website.

## Tahapan pengerjaan setelah audit disetujui

A. Integrasi Hostinger:
- migration tabel job/transcript/topic (atau adaptasi tabel yang sudah ada);
- endpoint upload tetap menggunakan Media Library yang ada;
- service dispatch job ke Awan;
- callback endpoint dengan autentikasi;
- status polling/push untuk frontend;
- UI status queued/processing/completed/failed;
- viewer transkrip dengan timestamp dan topik.

B. Integrasi Awan:
- deploy service worker dari folder `worker/`;
- set secret dan allowlist domain;
- Redis private;
- satu concurrency;
- logging/monitoring.

C. Pengujian:
- file pendek 2–5 menit;
- file 30 menit;
- file 60–120 menit;
- bahasa Indonesia dan Jepang;
- file rusak, ukuran terlalu besar, URL kedaluwarsa, callback gagal, worker restart;
- uji dua job berurutan, bukan concurrent dulu.

D. Operasional:
- dokumentasi deploy/rollback;
- backup dan retention;
- dashboard resource;
- estimasi waktu proses berdasarkan benchmark aktual.

## Aturan perubahan repository

- Jangan menghapus atau mengganti teknologi yang sudah dipakai tanpa alasan dan persetujuan.
- Jangan mengubah auth/storage utama.
- Buat perubahan sekecil mungkin dan ikuti konvensi repo.
- Tambahkan tests dan migrations.
- Jangan mengarang endpoint, nama tabel, atau struktur yang tidak ada.
- Jangan mengklaim selesai jika belum menjalankan test.
- Setelah setiap fase, laporkan file yang diubah, perintah test, hasil, dan pekerjaan tersisa.

## Output yang harus Anda hasilkan

1. `MANABI_INTEGRATION_AUDIT.md` sebelum perubahan.
2. Diagram arsitektur dan sequence flow.
3. Implementasi backend Hostinger sesuai stack aktual.
4. Implementasi frontend mengikuti desain MANABI yang sudah ada.
5. Konfigurasi Awan Worker.
6. Migrations/schema dan tests.
7. `.env.example` tanpa secret.
8. Panduan deployment, rollback, backup, dan troubleshooting.
9. Daftar asumsi/risiko dan hasil benchmark.

Mulai sekarang dengan **inspeksi repository saja**. Jangan coding atau mengubah file sampai audit dan rencana Anda disetujui.
