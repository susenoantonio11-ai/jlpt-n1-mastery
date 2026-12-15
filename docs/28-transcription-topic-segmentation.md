# 28. AI Transcription & Topic Segmentation (Media Library)

Fitur ini mengubah audio atau video pembelajaran (Bahasa Indonesia, Bahasa Jepang, atau campuran) menjadi transkrip bertimestamp yang dikelompokkan per topik, lengkap dengan judul, ringkasan, dan kata kunci. Semua hasil tersimpan di database MANABI dan terhubung ke file sumber di Media Library.

## 1. Hasil audit sebelum implementasi

| Aspek | Temuan |
|---|---|
| Frontend | Next.js 16 (App Router), Tailwind 4, shadcn, i18n id/en/ja (`src/locales`) |
| Backend | FastAPI + SQLAlchemy 2 + Alembic, prefix `/api/v1` |
| Database | Neon PostgreSQL 18 (satu database, tidak dibuat database baru) |
| Autentikasi | JWT milik MANABI di cookie httpOnly, dependency `CurrentUser` |
| Media Library | Tabel `media_folders` dan `media_assets` (sebelumnya hanya audio dan gambar) |
| Penyimpanan file | Vercel Blob private (`media/{user_id}/...`), lokal untuk development |
| API | REST JSON, error `{code, message}`, frontend memanggil `/api/v1/*` lewat rewrite Next.js |
| Server dan GPU | Frontend dan FastAPI keduanya Vercel Functions (maks 300 dtk, tanpa GPU, tanpa disk permanen) |
| Background processing | Belum ada (tidak ada Redis, Celery, atau server permanen) |

Konsekuensi: faster-whisper dan Sentence Transformers tidak bisa berjalan di Vercel (ukuran paket dan batas 300 detik). Pemrosesan dipindah ke **worker terpisah** di VPS Hostinger (pilihan antonio, 14 Des 2026). Antrean job memakai **tabel PostgreSQL yang sudah ada** dengan `SELECT ... FOR UPDATE SKIP LOCKED`, sehingga tidak perlu Redis atau Celery.

## 2. Arsitektur

```
Browser (tab Media/Transkrip/Topik)
   │  POST /api/v1/media/transcriptions  (antrekan, 202)
   ▼
FastAPI di Vercel ──► tabel transcription_jobs (status queued)
                                   ▲  klaim job (SKIP LOCKED), progress, heartbeat
                                   │
              Worker di VPS (Docker): unduh dari Blob ─► FFmpeg 16 kHz mono ─► Silero VAD
              ─► chunk dipotong di tengah jeda ─► deteksi bahasa id/ja per ~30 dtk ─► faster-whisper
              ─► rapikan segmen ─► embedding MiniLM ─► change-point detection ─► simpan (1 transaksi)
```

Alur status: `queued → extracting → transcribing → segmenting → completed`, dengan cabang `failed` (retry otomatis 1, 2, 4 menit, maksimal 3 percobaan) dan `cancelled`.

### 2.1 Transkripsi (`backend/app/worker/`)

- **FFmpeg**: trek audio diekstrak ke WAV PCM 16 kHz mono di folder sementara job. File sumber tidak diubah. Normalisasi `loudnorm` hanya bila rata-rata volume di bawah -30 dB (`AUDIO_NORMALIZE=auto`).
- **Tidak memuat seluruh media ke RAM**: file Blob diunduh bertahap ke disk, WAV dibaca per jendela dengan modul `wave`, VAD diproses per blok 10 menit.
- **Silero VAD** (ONNX bawaan faster-whisper) mencari wilayah ucapan. Jeda panjang tidak dikirim ke model.
- **Chunk tanpa overlap**: batas chunk (~10 menit) diletakkan di tengah jeda, bukan di tengah kalimat, sehingga tidak ada kalimat yang terpotong, hilang, atau terduplikasi di batas. Ucapan tanpa jeda yang lebih panjang dari 15 menit dipotong di titik energi terendah. Sebagai pengaman tambahan, segmen identik yang bertumpuk waktu dibuang.
- **Bahasa**: mode otomatis mendeteksi bahasa per ~30 detik ucapan, dibatasi ke id dan ja (probabilitas `ms`, `jw`, `su` dijumlahkan ke `id` karena Whisper sering salah memberi label Melayu untuk bahasa Indonesia). Bagian berurutan dengan bahasa sama ditranskripsi bersama. Mode manual memakai satu bahasa. Tugas selalu `transcribe`, tidak pernah `translate`.
- **Parameter Whisper**: `beam_size=5`, `vad_filter=True`, `word_timestamps=True`, `condition_on_previous_text=False` (mengurangi pengulangan pada audio panjang), `hallucination_silence_threshold=2.0`.
- **Confidence**: rata-rata probabilitas kata dari model (0 sampai 1). Di bawah 0,5 diberi label "kurang yakin" di UI.
- **Model**: `small` (default) dan `medium`. Hanya satu model Whisper berada di memori per proses.

### 2.2 Segmentasi topik (`backend/app/services/topic_segmentation.py`, `transcript_text.py`)

Modul terpisah dari transkripsi. Metode TextTiling (Hearst, 1997) dengan embedding kalimat seperti Solbiati dkk. (2021):

1. Setiap segmen diberi embedding `paraphrase-multilingual-MiniLM-L12-v2` (ternormalisasi).
2. Kemiripan kosinus antara rata-rata jendela kiri dan kanan (4 segmen) dihitung di setiap celah.
3. Skor kedalaman lembah. Batas topik = lembah lokal yang melewati ambang adaptif `mean + 0,5 × std` dan minimal 0,10. Jumlah topik tidak ditetapkan.
4. Durasi minimum (90 dtk) dan maksimum (20 menit) hanya pengaman: topik terlalu pendek digabung lewat batas terlemahnya, topik terlalu panjang dipecah di celah terdalam. Jeda hening saja tidak membuat topik baru.

Judul, ringkasan, dan kata kunci **ekstraktif dan lokal** (tanpa API, tanpa model generatif):

- Kata kunci: c-TF-IDF (Grootendorst, 2022). Bahasa Jepang ditokenisasi SudachiPy, bahasa Indonesia dengan regex dan daftar stopword.
- Ringkasan: 1 sampai 3 kalimat transkrip apa adanya yang paling dekat ke centroid embedding topik.
- Judul: 2 sampai 3 frasa kunci teratas.

Karena semuanya diambil dari teks transkrip, judul dan ringkasan tidak bisa memuat informasi yang tidak ada di rekaman. Kekurangannya, judul berupa gabungan kata kunci, bukan kalimat yang luwes. User bisa mengedit judul dan ringkasan.

**Belum dikalibrasi**: ambang segmentasi belum diuji dengan data berlabel bahasa Indonesia/Jepang. Semua ambang bisa diatur lewat environment worker (`TOPIC_*`).

## 3. Database (migration `8390f7f05722`)

Tambahan saja, tidak menghapus data lama. Semua tabel terhubung ke `media_assets` dengan `ON DELETE CASCADE`.

| Tabel | Kolom utama | Catatan |
|---|---|---|
| `transcription_jobs` | media_id, user_id, status, progress, stage_message, language, detected_language, model_name, enable_topics, error_message, attempts, max_attempts, cancel_requested, available_at, worker_id, heartbeat_at, started_at, completed_at, metrics | Indeks unik parsial: satu job aktif per media (idempoten). Indeks antrean parsial `status='queued'` |
| `transcripts` | media_id, job_id (unik), language, full_text, processing_metadata | Metadata: durasi, detik ucapan, batas chunk, jendela bahasa, model |
| `transcript_segments` | transcript_id, sequence_number, start_time, end_time, text, original_text, language, confidence | CHECK waktu valid dan confidence 0-1 |
| `transcript_topics` | transcript_id, sequence_number, title, summary, keywords, start_time, end_time, title_edited, summary_edited, boundary_score | Unik (transcript, urutan) DEFERRABLE untuk gabung/pisah |
| `topic_segments` | topic_id, segment_id, sequence_number | Unik per segmen: topik mempartisi transkrip |

`media_assets.kind` sekarang juga menerima `video` (mp4, webm, mov, maks 250 MB).

## 4. API

Semua endpoint memakai auth cookie MANABI dan hanya melayani pemilik file media. Spesifikasi `/api/media/transcriptions/...` dipetakan ke konvensi proyek `/api/v1/media/transcriptions/...`.

| Method | Path | Keterangan |
|---|---|---|
| GET | `/media/transcriptions/options` | Bahasa, model, batas video, heartbeat worker terakhir |
| POST | `/media/transcriptions` | Body `{media_id, language: auto\|id\|ja, model: small\|medium, enable_topics}`. 202 job baru, 200 bila media sudah punya job aktif |
| GET | `/media/transcriptions?media_id=` | Riwayat job untuk satu media (terbaru dulu) |
| GET | `/media/transcriptions/{id}` | Status, progress, pesan tahap, error, posisi antrean, lama antre, metrik |
| GET | `/media/transcriptions/{id}/result` | Transkrip lengkap + segmen (dengan `topic_id`) |
| GET | `/media/transcriptions/{id}/topics` | Topik + `segment_ids` |
| PATCH | `/media/transcriptions/{id}/topics/{topicId}` | `{title?, summary?}` |
| POST | `/media/transcriptions/{id}/topics/merge` | `{topic_ids: [...]}` topik berurutan |
| POST | `/media/transcriptions/{id}/topics/{topicId}/split` | `{segment_id}` segmen pertama topik baru |
| PATCH | `/media/transcriptions/{id}/segments/{segmentId}` | `{text}`. Teks asli model disimpan di `original_text` |
| POST | `/media/transcriptions/{id}/retry` | Untuk job `failed` atau `cancelled` |
| POST | `/media/transcriptions/{id}/cancel` | Antre: langsung batal. Berjalan: worker berhenti di titik aman berikutnya |
| GET | `/media/transcriptions/{id}/export?format=txt\|docx\|srt\|vtt&include_topics=true` | File unduhan |

Swagger lengkap tersedia di `/api/docs` saat development.

## 5. Frontend

Detail file audio/video di Media Library sekarang punya pemutar di atas tiga tab (`components/media/transcription/`):

- **Media**: pengaturan transkripsi (bahasa, model, segmentasi topik), status pemrosesan (progress bar, tahap ekstraksi/transkripsi/segmentasi, posisi antrean, peringatan bila worker belum mengambil job, pesan error, batal, coba lagi). Fitur transkrip Gemini lama dan tombol "Buat soal dari audio ini" tetap ada di tab ini.
- **Transkrip**: seluruh segmen dengan timestamp (klik untuk memutar), sorotan segmen yang sedang diputar, opsi ikuti pemutaran, pencarian dengan sorotan, edit teks inline, label "diedit" dan "kurang yakin", ekspor TXT/DOCX/SRT/VTT.
- **Topik**: daftar topik (urutan, waktu, judul, jumlah segmen), detail (ringkasan, kata kunci, segmen terkait), edit judul dan ringkasan, gabung topik berurutan (centang), pisah topik di segmen tertentu.

Media Library juga mendapat tab **Video**. Desain mengikuti token Kosakata & Kanji (vk-red, pill, panel rounded-2xl, ivory). Semua teks ada di namespace `trx` untuk id/en/ja. URL halaman tidak berubah.

## 6. Instalasi dan konfigurasi worker

> **Pembaruan 15 Des 2026:** produksi memakai **VPS Awan dengan pola push + callback** (disetujui antonio), bukan worker yang polling Neon. Panduan deploy ada di [`ai-worker/README.md`](../ai-worker/README.md) dan alasannya di [`ai-worker/MANABI_INTEGRATION_AUDIT.md`](../ai-worker/MANABI_INTEGRATION_AUDIT.md). Polling tiap 5 detik membuat compute Neon Free tidak pernah tidur (sekitar 182 dari kuota 100 CU-jam per bulan). Mode database di bawah ini tetap ada untuk development lokal (`AI_WORKER_URL` kosong).

### 6.1 Environment (`deploy/.env.worker`, contoh di `deploy/.env.worker.example`)

| Variabel | Default | Fungsi |
|---|---|---|
| `DATABASE_URL` | wajib | Neon yang sama dengan backend (disarankan role khusus, lihat 6.3) |
| `BLOB_READ_WRITE_TOKEN` | wajib | Token Blob store `jlpt-n1-uploads` untuk membaca file media |
| `WORKER_MODELS` | `small,medium` | Model yang dilayani worker ini |
| `WHISPER_COMPUTE_TYPE` | `int8` | Kuantisasi CPU |
| `WHISPER_CPU_THREADS` | `0` | 0 = otomatis |
| `WHISPER_BEAM_SIZE` | `5` | |
| `CHUNK_SECONDS` | `600` | Target panjang chunk |
| `LANGUAGE_WINDOW_SECONDS` | `30` | Jendela deteksi bahasa mode otomatis |
| `AUDIO_NORMALIZE` | `auto` | off, on, auto |
| `MAX_MEDIA_SECONDS` | `14400` | Tolak media lebih dari 4 jam |
| `MIN_FREE_RAM_MB` | `512` | Job tidak diklaim bila RAM sisa kurang |
| `STALE_SECONDS` | `900` | Job dengan heartbeat lebih lama dianggap worker mati, diantrekan ulang |
| `TOPIC_WINDOW`, `TOPIC_DEPTH_STD_FACTOR`, `TOPIC_MIN_DEPTH`, `TOPIC_MIN_SECONDS`, `TOPIC_MAX_SECONDS` | 4, 0.5, 0.10, 90, 1200 | Pengaman segmentasi topik |

### 6.2 Deploy mode database di VPS (tidak dipakai di produksi, lihat catatan di atas)

1. Beli VPS KVM di hPanel, pilih template **Ubuntu 24.04 with Docker** (atau Ubuntu biasa lalu `curl -fsSL https://get.docker.com | sh`).
2. Masuk lewat SSH: `ssh root@IP_VPS`.
3. Ambil kode. Repo bersifat private, jadi buat **deploy key read-only**: `ssh-keygen -t ed25519 -f ~/.ssh/manabi_deploy -N ""`, tempel isi `~/.ssh/manabi_deploy.pub` di GitHub repo > Settings > Deploy keys (tanpa write access), lalu
   `GIT_SSH_COMMAND="ssh -i ~/.ssh/manabi_deploy" git clone git@github.com:susenoantonio11-ai/jlpt-n1-mastery.git /opt/manabi`
4. `cd /opt/manabi && cp deploy/.env.worker.example deploy/.env.worker && nano deploy/.env.worker` lalu isi `DATABASE_URL` dan `BLOB_READ_WRITE_TOKEN`. File ini tidak boleh di-commit.
5. KVM 1: `WORKER_MEM_LIMIT=3g WORKER_CPUS=1`. KVM 2: `WORKER_MEM_LIMIT=6g WORKER_CPUS=2`.
6. Jalankan: `docker compose -f deploy/docker-compose.worker.yml --env-file deploy/.env.worker up -d --build`
7. Lihat log: `docker compose -f deploy/docker-compose.worker.yml logs -f worker`. Saat job pertama, model Whisper (~480 MB untuk small) dan MiniLM (~470 MB) diunduh dari Hugging Face ke volume `models`.
8. Update kode: `git pull` lalu ulangi langkah 6. Worker dihentikan dengan rapi (job berjalan dikembalikan ke antrean).

Worker tidak membuka port apa pun. Koneksi keluar hanya ke Neon, Vercel Blob, dan Hugging Face (unduhan model sekali).

### 6.3 Role database khusus worker (disarankan)

```sql
CREATE ROLE manabi_worker LOGIN PASSWORD '...';
GRANT CONNECT ON DATABASE neondb TO manabi_worker;
GRANT USAGE ON SCHEMA public TO manabi_worker;
GRANT SELECT ON media_assets TO manabi_worker;
GRANT UPDATE (duration_seconds) ON media_assets TO manabi_worker;
GRANT SELECT, UPDATE ON transcription_jobs TO manabi_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON transcripts, transcript_segments, transcript_topics, topic_segments TO manabi_worker;
```

Dengan role ini, worker yang bocor tidak bisa membaca tabel user, password hash, atau soal.

### 6.4 Development lokal

```bash
cd backend
pip install torch --index-url https://download.pytorch.org/whl/cpu   # Linux. macOS: pip install torch
pip install -r requirements-worker.txt
# ffmpeg harus terpasang (apt install ffmpeg / brew install ffmpeg)
STORAGE_BACKEND=local python -m app.worker
```

## 7. Keamanan

- Otorisasi sama dengan Media Library (`own_asset`): user lain mendapat 404.
- Tipe file divalidasi (ekstensi, content type Blob, magic bytes untuk upload lokal), ukuran dibatasi per jenis (audio 150 MB, video 250 MB).
- Path Blob dicek terhadap prefix `media/{user_id}/` dan `..` ditolak. Storage lokal mencegah path traversal.
- Lokasi file internal tidak pernah dikirim ke browser. Pemutar memakai URL Blob bertanda tangan berumur pendek.
- File sementara worker ada di folder per job dan dihapus di `finally`, folder lama (lebih dari 6 jam) disapu berkala.
- Audio tidak dikirim ke layanan eksternal. Tidak ada API key di frontend.
- Catatan: fitur transkrip Gemini lama (tombol "Transkripsi AI") tetap mengirim audio ke Gemini seperti sebelumnya. Fitur baru tidak.

## 8. Laporan pengujian (14 Des 2026)

### Yang sudah dijalankan dan lulus

| Pengujian | Hasil |
|---|---|
| Backend pytest seluruhnya | 169 lulus (termasuk 19 test baru) |
| `test_topic_segmentation.py` (embedding sintetis) | Batas topik terdeteksi tanpa jumlah tetap, satu topik tanpa batas palsu, pengaman durasi min/maks, tidak ada segmen hilang/ganda, ringkasan dan kata kunci hanya dari teks sumber, kata kunci Jepang via Sudachi |
| `test_transcriptions.py` | Idempotensi job, otorisasi antar user, validasi bahasa/model/jenis file, batal dan retry, klaim SKIP LOCKED dan filter model, backoff retry, pemulihan job macet, edit segmen, gabung/pisah topik, ekspor 4 format, cascade saat media dihapus, chunk tidak pernah memotong ucapan, label Melayu dipetakan ke Indonesia, duplikat batas dibuang, worker memproses audio campuran nyata (FFmpeg + Silero VAD asli, ASR palsu), file sementara dibersihkan, gagal pada file rusak |
| `e2e/transcription.mjs` | 9/9: upload MP3 + MP4, antre dari UI, worker (alur asli, ASR dan embedding diganti naskah), 11 segmen urut, cari, klik timestamp memutar audio/video, edit, 3 topik sesuai isi, pisah/gabung, edit judul, ekspor SRT/VTT/TXT/DOCX, batal + retry video, i18n en/ja, mobile 390 px |
| `e2e/media-library.mjs`, `phase8.mjs`, `i18n-apply.mjs` | Lulus. `phase7.mjs` semua langkah fungsional lulus, hanya gagal karena error dev "instant navigation" Next.js yang juga ada di `main` |

### Yang BELUM diuji (jujur)

Sandbox pengembangan tidak bisa mengakses Hugging Face dan download.pytorch.org, sehingga **model Whisper dan MiniLM asli belum pernah dijalankan**. Akibatnya skenario berikut dari spesifikasi **belum diuji**:

1. Audio Indonesia 5 menit dan 60 menit (akurasi WER).
2. Audio Jepang 5 menit dan 60 menit (akurasi CER).
3. Audio campuran Indonesia-Jepang dengan model asli.
4. Video MP4 60 menit (waktu proses dan RAM puncak di KVM).
5. Audio bernoise dan jeda panjang dengan model asli (VAD sudah diuji dengan suara sintetis espeak-ng saja).
6. Kualitas topik dengan embedding MiniLM asli (ambang belum dikalibrasi).
7. Build image `Dockerfile.worker` (butuh download.pytorch.org).

Rencana uji setelah VPS aktif: jalankan worker, proses rekaman nyata 5 dan 60 menit untuk id, ja, campuran, MP4, bernoise. Catat dari kolom `metrics` (waktu tiap tahap, `realtime_factor`, `peak_rss_mb`, CPU), lalu hitung WER/CER terhadap transkrip manual beberapa menit sampel dan sesuaikan ambang `TOPIC_*`.

## 9. Dependensi dan lisensi

| Komponen | Versi | Lisensi | Dipakai di |
|---|---|---|---|
| faster-whisper | 1.2.1 | MIT | Worker |
| CTranslate2 | 4.x (dependensi faster-whisper) | MIT | Worker |
| Model `Systran/faster-whisper-small` / `-medium` | konversi Whisper OpenAI | MIT (kartu model HF) | Worker, diunduh saat pertama dipakai |
| Silero VAD (ONNX bawaan faster-whisper) | v6 | MIT | Worker |
| sentence-transformers | 6.3.0 | Apache-2.0 | Worker |
| Model `paraphrase-multilingual-MiniLM-L12-v2` | | Apache-2.0 (kartu model HF) | Worker |
| PyTorch (CPU) | 2.15.0 | BSD-3-Clause dan lain-lain | Worker |
| FFmpeg (paket Debian) | dari image | LGPL/GPL, dipanggil sebagai program terpisah (tidak di-link) | Worker |
| numpy | 2.5.5 | BSD-3-Clause | Worker, test |
| psutil | 7.2.2 | BSD-3-Clause | Worker |
| SudachiPy + SudachiDict-small | sudah ada | Apache-2.0 | API dan worker (kata kunci Jepang) |
| python-docx | sudah ada | MIT | Ekspor DOCX |

Sebelum dipakai komersial, cek ulang lisensi versi model yang benar-benar terunduh (revision tercatat di cache Hugging Face) dan konfigurasi build FFmpeg.

## 10. File yang ditambah dan diubah

Ditambah:
- `backend/alembic/versions/20261214_8390f7f05722_transkripsi_dan_segmentasi_topik_media.py`
- `backend/app/models/transcription.py`, `backend/app/schemas/transcription.py`
- `backend/app/services/transcription_service.py`, `transcript_text.py`, `topic_segmentation.py`, `transcript_export.py`
- `backend/app/api/v1/endpoints/transcriptions.py`
- `backend/app/worker/` (`__init__`, `__main__`, `config`, `audio`, `asr`, `pipeline`, `jobs`, `runner`)
- `backend/requirements-worker.txt`, `backend/Dockerfile.worker`, `backend/scripts/e2e_fake_worker.py`
- `backend/tests/test_topic_segmentation.py`, `backend/tests/test_transcriptions.py`
- `deploy/docker-compose.worker.yml`, `deploy/.env.worker.example`
- `frontend/src/lib/transcription-schemas.ts`
- `frontend/src/components/media/transcription/` (`transcription-panel`, `transcription-status`, `transcript-viewer`, `topic-viewer`)
- `e2e/transcription.mjs`, dokumen ini

Diubah:
- `backend/app/models/enums.py` (MediaKind.VIDEO, TranscriptionStatus), `models/__init__.py`
- `backend/app/services/media_service.py` (video mp4/webm/mov, batas 250 MB, magic bytes)
- `backend/app/services/storage.py` (`download_to` bertahap)
- `backend/app/api/v1/router.py`, `endpoints/media.py`, `backend/app/main.py` (batas body upload lokal Media Library)
- `backend/requirements-dev.txt` (numpy untuk test)
- `frontend/src/components/media/media-library.tsx` (tab Video, panel transkripsi di detail audio/video)
- `frontend/src/lib/media-schemas.ts`, `upload-types.ts`, `app/api/uploads/blob/route.ts`
- `frontend/src/locales/{id,en,ja}.json` (namespace `trx`, label video)
- `e2e/media-library.mjs` (tab Video sekarang ada)

## Referensi

- Hearst, M. A. (1997). TextTiling: Segmenting text into multi-paragraph subtopic passages. *Computational Linguistics*, 23(1), 33-64.
- Solbiati, A., Heffernan, K., Damaskinos, G., Poddar, S., Modi, S., & Calì, J. (2021). Unsupervised Topic Segmentation of Meetings with BERT Embeddings. arXiv:2106.12978.
- Grootendorst, M. (2022). BERTopic: Neural topic modeling with a class-based TF-IDF procedure. arXiv:2203.05794.
- Radford, A., dkk. (2022). Robust Speech Recognition via Large-Scale Weak Supervision (Whisper). arXiv:2212.04356.
- Reimers, N., & Gurevych, I. (2020). Making Monolingual Sentence Embeddings Multilingual using Knowledge Distillation. arXiv:2004.09813.
