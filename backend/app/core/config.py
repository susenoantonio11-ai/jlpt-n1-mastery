"""Konfigurasi aplikasi. Semua nilai sensitif dibaca dari environment variable."""
from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore",
                                      env_ignore_empty=True)

    app_name: str = "MANABI API"
    environment: Literal["development", "test", "production"] = "development"
    debug: bool = False
    api_v1_prefix: str = "/api/v1"

    database_url: str = Field(
        default="postgresql+psycopg://jlpt:jlpt_dev_password@localhost:5432/jlpt_n1",
        description="SQLAlchemy URL. Ganti di production.",
    )
    db_pool_size: int = 5
    db_max_overflow: int = 5
    db_pool_recycle_seconds: int = 300  # Neon/serverless Postgres menutup koneksi idle

    # Auth
    jwt_secret_key: SecretStr = Field(default=SecretStr("dev-only-change-me-please-32bytes-min"))
    jwt_algorithm: str = "HS256"
    access_token_ttl_minutes: int = 15
    refresh_token_ttl_days: int = 7
    cookie_secure: bool = False  # True di production (HTTPS)
    cookie_domain: str | None = None

    # Origin frontend yang diizinkan (CORS + cek Origin untuk CSRF). Boleh JSON list atau dipisah koma.
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:3000"]

    # Rahasia bersama antara proxy Next.js dan backend. Bila diisi, semua request /api (kecuali health)
    # wajib membawa header X-Proxy-Secret yang cocok, sehingga backend tidak bisa diakses langsung
    # dan header X-Forwarded-For (dipakai rate limit) hanya berasal dari proxy tepercaya.
    proxy_shared_secret: SecretStr | None = None

    # Swagger UI di /api/docs. Default: aktif kecuali di production.
    enable_api_docs: bool | None = None

    # Batas ukuran body request JSON (KB). Endpoint upload (Phase 3) memakai max_upload_mb.
    max_request_kb: int = 512

    # Rate limiting
    rate_limit_default: str = "120/minute"
    rate_limit_auth: str = "10/minute"
    # Storage limiter. Kosong = memori proses (hanya akurat untuk satu proses). Di VPS Awan pakai Redis,
    # mis. redis://redis:6379/1 (DB index berbeda dari antrean worker), agar bisa WEB_CONCURRENCY > 1.
    rate_limit_storage_uri: str | None = None

    # AI provider (Phase 3 dan 4).
    # auto = pakai Gemini bila GEMINI_API_KEY ada, lalu Anthropic bila ANTHROPIC_API_KEY ada, selain itu none.
    # mock = provider tiruan deterministik untuk test dan demo lokal (tidak memanggil jaringan).
    ai_provider: Literal["auto", "none", "gemini", "anthropic", "openai", "mock"] = "auto"
    ai_model: str | None = None  # kosong = default per provider
    ai_fallback_model: str | None = None  # dipakai bila model utama kena rate limit (429)
    ai_timeout_seconds: int = 300  # effort high pada halaman 読解 bisa makan waktu beberapa menit
    # Tingkat usaha model Anthropic (low|medium|high|xhigh|max). Mode AI dipakai admin untuk akurasi tinggi (読解),
    # jadi default high. Turunkan ke medium/low untuk menghemat biaya.
    ai_effort: Literal["low", "medium", "high", "xhigh", "max"] = "high"
    # Batas panggilan AI per user per hari (melindungi kuota free tier). 0 = tanpa batas.
    ai_daily_limit_per_user: int = 150
    gemini_api_key: SecretStr | None = None
    anthropic_api_key: SecretStr | None = None
    openai_api_key: SecretStr | None = None
    # Provider OpenAI-compatible (default Awan AI). Bisa ditimpa admin di Setting > Pengaturan AI.
    openai_base_url: str | None = None  # kosong = https://my.awan.co.id/api/v1
    openai_model: str | None = None     # kosong = sonnet-5
    # Master key enkripsi rahasia yang diisi admin lewat halaman Pengaturan AI (disimpan terenkripsi di Postgres).
    # Format key Fernet. Kosong = diturunkan dari JWT_SECRET_KEY (lihat app/core/secret_box.py).
    secrets_encryption_key: SecretStr | None = None

    # Storage file user. Target produksi: s3 (object storage S3-compatible di VPS Awan, mis. MinIO).
    # auto = s3 bila S3_BUCKET dan S3_ENDPOINT_URL diisi, lalu vercel_blob bila token Blob ada (masa transisi),
    # selain itu local (hanya development dan test). Di production, local ditolak saat start.
    storage_backend: Literal["auto", "local", "vercel_blob", "s3"] = "auto"
    storage_local_dir: str = "./storage"

    # Object storage S3-compatible. Postgres hanya menyimpan metadata dan storage_key, isi file ada di bucket.
    s3_endpoint_url: str | None = None          # endpoint internal yang dipakai backend, mis. http://minio:9000
    # Endpoint yang dipakai browser dan worker untuk URL bertanda tangan, mis. https://files.manabi.nexstudio.id.
    # Tanda tangan S3 mengikat host, jadi URL presigned harus dibuat dengan host publik ini. Kosong = s3_endpoint_url.
    s3_public_endpoint_url: str | None = None
    s3_bucket: str | None = None
    s3_region: str = "us-east-1"
    s3_access_key_id: SecretStr | None = None
    s3_secret_access_key: SecretStr | None = None
    s3_force_path_style: bool = True            # MinIO/Garage/SeaweedFS: http://host/bucket/key
    s3_presign_get_seconds: int = 900           # umur URL unduh/putar (browser dan worker)
    s3_presign_upload_seconds: int = 1800       # umur form upload langsung browser -> bucket
    max_upload_mb: int = 25
    max_pages_per_document: int = 60
    # OCR Jepang untuk PDF hasil scan (Choukai Studio). Kosong = OCR dimatikan (halaman scan dilaporkan gagal).
    ocr_tesseract_cmd: str | None = "tesseract"
    # OCR lokal untuk Document Import / Content Studio (PDF scan dan gambar). Tanpa API eksternal.
    ocr_languages: str = "jpn+eng"               # paket bahasa Tesseract; jpn wajib, eng dipakai bila terpasang
    ocr_page_timeout_seconds: int = 120          # batas waktu OCR per halaman
    ocr_max_concurrency: int = 2                 # OCR berjalan paralel maksimal sekian halaman per proses backend

    # Worker transkripsi di VPS (pola push + callback, lihat ai-worker/). Bila AI_WORKER_URL kosong, job
    # tetap di tabel transcription_jobs untuk worker mode database (python -m app.worker, development).
    ai_worker_url: str | None = None              # mis. https://ai-worker.nexstudio.id
    ai_worker_token: SecretStr | None = None      # Bearer MANABI -> worker (POST /v1/jobs)
    ai_worker_callback_token: SecretStr | None = None  # Bearer worker -> MANABI (/internal/transcriptions)
    ai_worker_dispatch_timeout: float = 8.0
    ai_worker_redispatch_seconds: int = 60        # jeda minimal kirim ulang job yang belum diterima worker
    ai_worker_stale_seconds: int = 900            # tanpa progress selama ini = worker dianggap mati

    @property
    def remote_worker_enabled(self) -> bool:
        return bool(self.ai_worker_url and self.ai_worker_token and self.ai_worker_callback_token)

    @field_validator("database_url")
    @classmethod
    def _normalize_db_url(cls, v: str) -> str:
        # Penyedia managed Postgres (Neon, Render, Supabase) memberi URL postgres:// atau postgresql://.
        # SQLAlchemy butuh nama driver eksplisit agar memakai psycopg 3.
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _parse_origins(cls, v):
        if isinstance(v, str):
            v = v.strip()
            if v.startswith("["):
                import json
                v = json.loads(v)
            else:
                v = [o for o in (x.strip() for x in v.split(",")) if o]
        return [o.rstrip("/") for o in v]

    def ai_key(self, provider: str) -> str | None:
        """API key efektif: key terenkripsi yang diisi admin (Postgres) lebih dulu, lalu env. Tidak pernah dilog."""
        from app.services import ai_keys
        return ai_keys.effective_key(provider)

    @property
    def resolved_ai_provider(self) -> str:
        if self.ai_provider != "auto":
            if self.ai_provider in ("gemini", "anthropic", "openai") and not self.ai_key(self.ai_provider):
                return "none"
            return self.ai_provider
        # auto: provider pilihan admin (Pengaturan AI) bila key-nya ada, lalu Gemini, Anthropic, OpenAI
        from app.services import ai_keys
        preferred = ai_keys.preferred_provider()
        if preferred and self.ai_key(preferred):
            return preferred
        for p in ("gemini", "anthropic", "openai"):
            if self.ai_key(p):
                return p
        return "none"

    @property
    def resolved_storage_backend(self) -> str:
        if self.storage_backend != "auto":
            return self.storage_backend
        import os
        if self.s3_bucket and self.s3_endpoint_url:
            return "s3"
        if os.environ.get("BLOB_READ_WRITE_TOKEN") or os.environ.get("BLOB_STORE_ID"):
            return "vercel_blob"
        # Di Vercel disk function bersifat sementara: tanpa Blob, upload tidak boleh disimpan ke disk lokal
        if os.environ.get("VERCEL"):
            return "unavailable"
        return "local"

    @property
    def api_docs_enabled(self) -> bool:
        return self.enable_api_docs if self.enable_api_docs is not None else self.environment != "production"

    @field_validator("jwt_secret_key")
    @classmethod
    def _secret_length(cls, v: SecretStr) -> SecretStr:
        if len(v.get_secret_value()) < 32:
            raise ValueError("JWT_SECRET_KEY minimal 32 karakter")
        return v

    @field_validator("secrets_encryption_key")
    @classmethod
    def _fernet_key(cls, v: SecretStr | None) -> SecretStr | None:
        if v is None or not v.get_secret_value().strip():
            return None
        from cryptography.fernet import Fernet
        try:
            Fernet(v.get_secret_value().strip().encode())
        except Exception as e:  # pesan tanpa isi key
            raise ValueError("SECRETS_ENCRYPTION_KEY harus key Fernet (base64 urlsafe 32 byte)") from e
        return v

    def assert_production_safe(self) -> None:
        if self.environment == "production":
            if self.jwt_secret_key.get_secret_value().startswith("dev-only"):
                raise RuntimeError("JWT_SECRET_KEY default tidak boleh dipakai di production")
            if not self.cookie_secure:
                raise RuntimeError("COOKIE_SECURE harus true di production")
            secret = self.proxy_shared_secret.get_secret_value() if self.proxy_shared_secret else ""
            if len(secret) < 32:
                raise RuntimeError("PROXY_SHARED_SECRET (minimal 32 karakter) wajib diisi di production")
            if not self.cors_origins or any(not o.startswith("https://") for o in self.cors_origins):
                raise RuntimeError("CORS_ORIGINS di production wajib berisi origin https:// frontend")
            if "jlpt_dev_password" in self.database_url:
                raise RuntimeError("DATABASE_URL masih memakai password development")
            if self.resolved_storage_backend == "local":
                raise RuntimeError("Storage lokal tidak boleh dipakai di production. Isi S3_ENDPOINT_URL, S3_BUCKET, "
                                   "S3_ACCESS_KEY_ID, dan S3_SECRET_ACCESS_KEY (object storage VPS Awan)")
            if self.resolved_storage_backend == "s3":
                if not (self.s3_bucket and self.s3_endpoint_url and self.s3_access_key_id and self.s3_secret_access_key):
                    raise RuntimeError("STORAGE_BACKEND=s3 butuh S3_ENDPOINT_URL, S3_BUCKET, S3_ACCESS_KEY_ID, "
                                       "dan S3_SECRET_ACCESS_KEY")
                if not (self.s3_public_endpoint_url or "").startswith("https://"):
                    raise RuntimeError("S3_PUBLIC_ENDPOINT_URL di production wajib https:// (host file untuk browser)")


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.assert_production_safe()
    return s
