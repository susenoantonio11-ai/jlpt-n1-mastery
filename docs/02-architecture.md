# Step 2 sampai 6: Arsitektur, navigasi, database, API, pipeline AI, struktur folder

## Step 2. Arsitektur sistem

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js 16 App Router<br/>React 19, Tailwind 4, shadcn/ui, Recharts]
  end
  subgraph Web["Next.js server"]
    PX[proxy.ts<br/>cek sesi optimistis]
    RW[rewrite /api/* ]
  end
  subgraph API["FastAPI (Python 3.13)"]
    R[Router v1<br/>auth, users, dashboard, ...]
    S[Service layer<br/>auth, dashboard, streak, audit]
    AI[AI layer<br/>LLMProvider interface]
    DP[Document pipeline<br/>Phase 3]
    W[Worker ekstraksi<br/>Phase 3]
  end
  DB[(PostgreSQL 16<br/>+ pgvector + pg_trgm)]
  OBJ[(Object storage<br/>local / S3-compatible)]
  LLM[[LLM provider<br/>Claude / lainnya]]

  UI -->|HTTPS, cookie httpOnly| PX --> RW --> R --> S --> DB
  S --> AI --> LLM
  DP --> OBJ
  W --> DB
  W --> AI
```

Prinsip:

1. **Frontend tipis.** Next.js hanya merender UI dan meneruskan `/api/*`. Semua aturan bisnis, otorisasi, dan validasi ada di FastAPI.
2. **Backend berlapis.** `api` (HTTP dan validasi Pydantic) memanggil `services` (logika bisnis, transaksi) yang memakai `models` (SQLAlchemy 2). Fungsi murni seperti `compute_streak` dipisah agar mudah diuji.
3. **AI di balik interface.** `LLMProvider.generate_structured(system, user_content, schema)` mengembalikan objek yang **sudah** lolos validasi skema. Ganti vendor cukup dengan implementasi baru.
4. **Pekerjaan berat di worker.** OCR dan ekstraksi AI berjalan async lewat tabel `extraction_jobs`, sehingga request HTTP tetap cepat.
5. **Jejak audit.** Operasi penting dicatat ke `audit_logs` (login, logout, deteksi pencurian token, perubahan setting, nanti import dan approve soal).

## Step 3. Navigasi dan hierarki halaman

| Grup | Menu | Route | Phase | Isi utama |
|---|---|---|---|---|
| Belajar | Dashboard | `/dashboard` | 1 | Ringkasan progres, streak, target, grafik mingguan, kategori, grammar lemah, rekomendasi, jadwal, aktivitas |
| | Practice Center | `/practice`, `/practice/session/[id]` | 5 | Konfigurasi latihan, sesi soal, umpan balik |
| | Mock Examination | `/mock-exam`, `/mock-exam/[id]`, `/mock-exam/[id]/result` | 5 | Timer, lembar jawaban, hasil estimasi |
| | AI Tutor | `/tutor`, `/tutor/[conversationId]` | 4 | Chat dengan konteks soal |
| Konten | Question Bank | `/questions`, `/questions/new`, `/questions/[code]`, `/questions/[code]/edit`, `/questions/[code]/history` | 2 | Tabel, filter, detail soal + pembelajaran |
| | Document Import | `/import`, `/import/[jobId]`, `/import/[jobId]/review` | 3 | Upload, status job, layar verifikasi |
| | Grammar Library | `/grammar`, `/grammar/[code]`, `/grammar/compare`, `/grammar/map` | 4 | Detail, perbandingan, peta relasi |
| Evaluasi | Analytics | `/analytics` | 6 | Grafik dan rekomendasi berbasis data |
| | Study Planner | `/planner` | 6 | Jadwal, SRS, pengingat |
| Akun | Settings | `/settings` | 1 | Target harian, zona waktu, tema, furigana |
| Publik | Login, Daftar | `/login`, `/register` | 1 | |

Halaman yang belum dibangun menampilkan status "Belum tersedia" beserta rencana fiturnya, tanpa UI tiruan.

## Step 4. Skema database dan ERD

30 tabel, dibuat lewat migrasi Alembic `backend/alembic/versions/20261211_cffeab92e5b1_initial_schema.py`. Upgrade, downgrade, dan `alembic check` (model sama dengan migrasi) sudah diuji.

```mermaid
erDiagram
  users ||--|| user_settings : has
  users ||--o{ refresh_tokens : has
  users ||--o{ audit_logs : writes
  users ||--o{ documents : uploads
  documents ||--o{ extraction_jobs : processed_by
  extraction_jobs ||--o{ extracted_questions : detects
  extracted_questions }o--o| questions : approved_as
  users ||--o{ questions : owns
  documents ||--o{ questions : source_of
  questions ||--o{ question_options : has
  questions ||--o{ question_explanations : enriched_by
  questions ||--o{ question_revisions : history
  questions }o--o{ grammar_patterns : question_grammar
  questions }o--o{ vocabulary : question_vocabulary
  questions }o--o{ kanji : question_kanji
  questions }o--o{ tags : question_tags
  users ||--o{ tags : owns
  grammar_patterns ||--o{ grammar_relations : from
  grammar_patterns ||--o{ grammar_relations : to
  users ||--o{ user_answers : answers
  questions ||--o{ user_answers : answered_in
  question_options ||--o{ user_answers : selected
  users ||--o{ exam_sessions : takes
  exam_sessions ||--o{ exam_session_questions : contains
  questions ||--o{ exam_session_questions : used_in
  exam_sessions ||--o{ user_answers : groups
  users ||--o{ bookmarks : saves
  questions ||--o{ bookmarks : saved
  users ||--o{ study_notes : writes
  users ||--o{ learning_progress : srs_state
  users ||--o{ study_plans : plans
  study_plans ||--o{ study_plan_items : schedules
  users ||--o{ ai_conversations : chats
  ai_conversations ||--o{ ai_messages : contains

  users { uuid id PK
    string email "unik, case-insensitive"
    string password_hash "Argon2id"
    string role "learner|admin"
    bool is_demo }
  questions { uuid id PK
    string code "Q-000001, unik"
    uuid owner_id FK "NULL = konten sistem"
    string category "kanji|vocabulary|grammar|reading|listening"
    text stem_ja "konten ASLI"
    text passage_ja
    smallint difficulty "1-5"
    string answer_origin "source_document|user_verified|ai_suggested|unknown"
    string verification_status
    string source_type "manual|document|seed"
    uuid source_document_id FK
    vector embedding "1024, Phase 4" }
  question_options { uuid id PK
    uuid question_id FK
    smallint position "unik per soal"
    text text_ja
    bool is_correct "maks 1 per soal (partial unique index)" }
  question_explanations { uuid id PK
    uuid question_id FK
    string kind "furigana|translation_id|grammar|..."
    jsonb content
    string origin "source|ai_generated|user|analyzer"
    string verification_status
    string llm_model
    string prompt_version }
  extracted_questions { uuid id PK
    uuid job_id FK
    text source_excerpt "teks asli"
    jsonb detected "hasil AI tervalidasi"
    jsonb edited "koreksi user"
    float confidence
    jsonb uncertain_spans
    string review_status }
  user_answers { uuid id PK
    uuid user_id FK
    uuid question_id FK
    bool is_correct
    int time_spent_ms
    string mode
    timestamptz answered_at }
  learning_progress { uuid user_id PK
    string item_type PK
    uuid item_id PK
    float ease_factor
    int interval_days
    timestamptz due_at }
```

Catatan desain:

- **Integritas.** Foreign key di semua relasi. `ON DELETE CASCADE` untuk data milik user, `SET NULL` untuk referensi opsional (mis. dokumen sumber dihapus, soal tetap ada), `RESTRICT` untuk soal yang sudah dipakai di sesi ujian.
- **Constraint bisnis di database:** satu jawaban benar per soal (partial unique index), `difficulty` 1 sampai 5, `jlpt_level` 1 sampai 5, confidence 0 sampai 1, relasi grammar tidak boleh ke dirinya sendiri, email unik case-insensitive.
- **Indeks** untuk query yang sering: `user_answers(user_id, answered_at)`, `user_answers(user_id, question_id)`, `questions(category, difficulty)`, GIN trigram pada `questions.stem_ja` untuk pencarian teks Jepang (efektivitasnya untuk kueri pendek berbahasa Jepang akan diukur di Phase 2), `learning_progress(user_id, due_at)`.
- **`learning_progress` polimorfik** (`item_type`, `item_id`) tanpa FK fisik. Trade-off sadar: satu antrean review untuk soal, grammar, kosakata, dan kanji. Integritas dijaga service layer.
- **Soft delete** pada `questions` dan `documents` (`deleted_at`) agar riwayat jawaban tetap konsisten.
- **Backup:** `pg_dump` terjadwal harian + WAL archiving (PITR) di production, file upload di object storage dengan versioning. Detail di README bagian Deployment.

## Step 5. Arsitektur API dan pipeline AI

### Konvensi API

- Prefix `/api/v1`, JSON, dokumentasi OpenAPI otomatis di `/api/docs`.
- Error seragam: `{"error": {"code": "...", "message": "...", "fields": [...]}}`.
- Autentikasi: cookie `jlpt_access` (atau header `Authorization: Bearer`), refresh via `POST /auth/refresh`.
- Setiap response membawa `x-request-id` untuk penelusuran log.

### Endpoint Phase 1 (sudah berjalan)

| Method | Path | Auth | Keterangan |
|---|---|---|---|
| GET | `/api/v1/health` | - | Status API dan database |
| POST | `/api/v1/auth/register` | - | Daftar + langsung login. Rate limit 10/menit |
| POST | `/api/v1/auth/login` | - | Rate limit 10/menit. Pesan error sama untuk email tidak ada dan password salah |
| POST | `/api/v1/auth/refresh` | cookie refresh | Rotasi refresh token, deteksi pemakaian ulang |
| POST | `/api/v1/auth/logout` | - | Cabut refresh token, hapus cookie |
| GET | `/api/v1/auth/session` | ya | Data user aktif |
| GET | `/api/v1/users/me` | ya | Profil + settings |
| GET, PATCH | `/api/v1/users/me/settings` | ya | Target harian, zona waktu, tema, furigana, tanggal ujian |
| GET | `/api/v1/dashboard/summary` | ya | Semua data dashboard dalam satu request |

### Endpoint terencana

| Phase | Endpoint |
|---|---|
| 2 | `GET/POST /questions`, `GET/PATCH/DELETE /questions/{id}`, `POST /questions/{id}/duplicate`, `GET /questions/{id}/revisions`, `PUT/DELETE /questions/{id}/bookmark`, `GET/POST /questions/{id}/notes`, `GET/POST /tags` |
| 3 | `POST /documents` (multipart, validasi MIME + magic bytes + ukuran), `GET /documents`, `DELETE /documents/{id}`, `POST /documents/{id}/extract`, `GET /extraction-jobs/{id}`, `GET /extraction-jobs/{id}/candidates`, `PATCH /extracted-questions/{id}`, `POST /extraction-jobs/{id}/approve` |
| 4 | `POST /questions/{id}/enrich` (pilih jenis pengayaan), `PATCH /question-explanations/{id}`, `GET /grammar`, `GET /grammar/{id}`, `GET /grammar/compare?ids=`, `GET /grammar/graph`, `POST /ai/conversations`, `POST /ai/conversations/{id}/messages` (streaming SSE) |
| 5 | `POST /practice-sessions`, `POST /exam-sessions`, `POST /exam-sessions/{id}/answers`, `PATCH /exam-sessions/{id}/questions/{qid}` (tandai review), `POST /exam-sessions/{id}/submit`, `GET /exam-sessions/{id}/result` |
| 6 | `GET /analytics/overview`, `GET /analytics/grammar`, `GET /reviews/due`, `POST /reviews/{item}/grade`, `GET/POST /study-plans` |

### Pipeline dokumen dan AI (Phase 3 dan 4)

```mermaid
flowchart TD
  U[Upload file] --> V{Validasi<br/>ekstensi, magic bytes,<br/>ukuran, hak pakai}
  V -->|gagal| X[Tolak]
  V --> ST[Simpan file asli<br/>+ sha256, dedup per user]
  ST --> J[extraction_jobs: queued]
  J --> E1{Jenis file}
  E1 -->|PDF ber-teks| P1[PyMuPDF: teks per halaman + layout]
  E1 -->|PDF scan / gambar| P2[OCR Jepang<br/>confidence per span]
  E1 -->|DOCX/PPTX| P3[python-docx / python-pptx]
  E1 -->|DOC| P4[LibreOffice → DOCX]
  E1 -->|TXT| P5[Deteksi encoding<br/>UTF-8 / Shift_JIS]
  P1 & P2 & P3 & P4 & P5 --> RAW[(raw_text + pages<br/>disimpan apa adanya)]
  RAW --> DET[LLM: deteksi soal<br/>output JSON + skema]
  DET --> VAL{Validasi Pydantic<br/>+ aturan bisnis}
  VAL -->|gagal| RETRY[Retry 1x dengan pesan error<br/>lalu tandai failed]
  VAL --> CAND[(extracted_questions<br/>answer_origin, confidence)]
  CAND --> REV[Layar verifikasi manusia]
  REV -->|approve| Q[(questions + options)]
  Q --> ENR[Pengayaan]
  ENR --> F[Furigana: SudachiPy<br/>origin=analyzer]
  ENR --> L[LLM: terjemahan, grammar,<br/>penjelasan, strategi<br/>origin=ai_generated]
  F & L --> QE[(question_explanations<br/>verification_status=unverified)]
```

Aturan keamanan dan akurasi AI:

1. **Teks dokumen adalah data.** Dikirim di dalam tag pembatas pada pesan user, tidak pernah digabung ke system prompt. Model tidak diberi tool apa pun saat ekstraksi.
2. **Output terstruktur.** Memakai structured output (JSON schema) provider, lalu divalidasi ulang dengan Pydantic. Field wajib menyertakan `source_span` (kutipan teks asli) untuk setiap soal agar bisa dicek silang dengan `raw_text`. Soal yang kutipannya tidak ditemukan di teks asli ditolak.
3. **Kunci jawaban.** Hanya diberi `answer_origin=source_document` bila kutipan kunci jawaban ditemukan di dokumen. Selain itu `ai_suggested` dan UI menampilkan label "AI Suggested Answer, perlu verifikasi".
4. **Versi prompt** (`prompt_version`) dan model (`llm_model`) disimpan di setiap hasil, sehingga hasil lama bisa diproses ulang saat prompt diperbaiki.
5. **Furigana** dari analisis morfologi, bukan dari LLM, agar deterministik. LLM hanya dipakai untuk menandai bacaan yang kemungkinan salah konteks.
6. **Rekomendasi belajar** dihasilkan dari query data (aturan ambang yang transparan). LLM hanya boleh merangkum data tersebut, tidak boleh membuat klaim tanpa angka pendukung.

## Step 6. Struktur folder

```
jlpt-n1-mastery/
├── docker-compose.yml
├── README.md
├── docs/
│   ├── 01-requirements-analysis.md
│   ├── 02-architecture.md
│   └── 03-phase-1-report.md
├── backend/
│   ├── Dockerfile, requirements*.txt, alembic.ini, .env.example
│   ├── alembic/versions/                # migrasi berurutan
│   ├── app/
│   │   ├── main.py                      # app factory, middleware, error handler
│   │   ├── core/                        # config, security (Argon2, JWT), rate limit, logging
│   │   ├── db/                          # Base, naming convention, session
│   │   ├── models/                      # enums, user, content, learning (30 tabel)
│   │   ├── schemas/                     # Pydantic request/response
│   │   ├── api/deps.py                  # current user, role guard
│   │   ├── api/v1/endpoints/            # auth, users, dashboard, health
│   │   ├── services/                    # auth_service, dashboard_service, streak, audit
│   │   ├── ai/providers/                # LLMProvider interface (Phase 3/4)
│   │   └── seed/sample_content.py       # konten contoh orisinal
│   ├── scripts/seed.py
│   └── tests/                           # pytest (DB PostgreSQL nyata)
└── frontend/
    ├── Dockerfile, next.config.ts, components.json, .env.example
    └── src/
        ├── proxy.ts                     # guard rute (optimistis)
        ├── app/(auth)/login, register
        ├── app/(app)/dashboard, questions, import, practice, mock-exam,
        │            tutor, grammar, analytics, planner, settings
        ├── components/ui/               # shadcn/ui (Radix)
        ├── components/layout/           # AppShell, sidebar, header
        ├── components/dashboard/        # kartu statistik, grafik
        ├── components/auth/, common/
        └── lib/                         # api client, zod schemas, label, navigasi
```

## Strategi pengujian

| Lapisan | Alat | Cakupan sekarang | Rencana |
|---|---|---|---|
| Unit (logika murni) | pytest | `compute_streak` (6 kasus) | SRS, scoring estimasi, parser opsi |
| Integrasi API + DB | pytest + TestClient + PostgreSQL nyata | Auth (11), dashboard (4), constraint skema (3) | CRUD soal, upload, approve |
| Kontrak AI | pytest dengan provider palsu yang mengembalikan JSON rusak/benar | Belum | Phase 3 |
| Evaluasi kualitas AI | Set emas 50 sampai 100 soal berlabel manual, metrik presisi/recall deteksi soal dan akurasi kunci | Belum | Phase 3 dan 4 |
| End-to-end | Playwright (Chrome) | Login, salah password, validasi form, refresh token, logout, register, dark mode, mobile, settings | Ditambah per phase |
| Statis | `tsc`, ESLint, `alembic check` | Lulus | CI |
