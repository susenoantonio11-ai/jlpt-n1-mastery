"""Konfigurasi worker VPS (mode push + callback). Dibaca dari environment / file .env.worker."""
from functools import lru_cache

from pydantic import SecretStr

from app.worker.config import WorkerSettings


class RemoteSettings(WorkerSettings):
    # MANABI: tujuan callback dan unduhan media. Tetap di sini, tidak pernah diambil dari isi request.
    manabi_base_url: str = "https://manabi.nexstudio.id"
    worker_api_token: SecretStr = SecretStr("")       # MANABI -> worker (Bearer di POST /v1/jobs)
    manabi_callback_token: SecretStr = SecretStr("")  # worker -> MANABI (token berbeda)
    # Opsional: X-Proxy-Secret bila callback dikirim langsung ke backend (tanpa proxy Next yang mengisinya).
    # Hanya dikirim ke host MANABI, tidak pernah ke host file.
    manabi_proxy_secret: SecretStr = SecretStr("")
    # Cek job tertunda berkala saat antrean kosong (detik). 0 = mati (worker diam total saat tidak ada job).
    idle_poll_seconds: int = 30
    # Host tujuan redirect unduhan yang diizinkan, dipisah koma. Entri berawalan titik = akhiran domain,
    # selain itu harus sama persis. Utama: host publik object storage S3 di VPS Awan (S3_PUBLIC_ENDPOINT_URL
    # backend). Vercel Blob hanya untuk masa transisi.
    media_allowed_host_suffixes: str = "files.manabi.nexstudio.id,.blob.vercel-storage.com"
    allow_insecure_http: bool = False   # hanya untuk development lokal (http://localhost)

    redis_url: str = "redis://redis:6379/0"
    max_media_bytes: int = 300 * 1024 * 1024        # Media Library membatasi video 250 MB
    download_timeout_seconds: int = 900
    job_timeout_seconds: int = 6 * 3600
    progress_interval_seconds: float = 20.0         # jarak minimal laporan progress ke MANABI
    callback_attempts: int = 6                      # percobaan kirim hasil (backoff 2, 4, 8, ... dtk)
    # OCR lokal dokumen scan (Tesseract di image worker, tanpa API eksternal)
    ocr_tesseract_cmd: str = "tesseract"
    ocr_languages: str = "jpn+eng"
    ocr_page_timeout_seconds: int = 120
    ocr_max_pages: int = 200
    ocr_job_timeout_seconds: int = 2 * 3600
    # Pipeline OCR hybrid (docs/36): PP-OCRv6 Jepang (ONNX, CPU) + cross-check. "tesseract" = perilaku lama.
    ocr_engine: str = "ppocrv6"
    ocr_model_dir: str = "/models/ocr"        # cache model di volume /models yang sudah ada (bersama Whisper)
    ocr_model_size: str = "small"             # detektor + recognizer utama
    ocr_crosscheck_size: str = "medium"       # recognizer pembanding untuk baris mencurigakan ("none" = mati)
    ocr_threads: int = 2                      # thread onnxruntime (container worker dibatasi 2 CPU)
    ocr_model_download: bool = True           # unduh model sekali bila belum ada di cache (diverifikasi sha256)
    # False: model OCR dilepas setelah tiap dokumen (RAM ~0,9 GB) supaya transkripsi Whisper di container yang sama
    # tidak kehabisan memori. Model tetap dimuat sekali per dokumen, tidak per halaman.
    ocr_keep_models_loaded: bool = False

    @property
    def allowed_suffixes(self) -> list[str]:
        return [h.strip().lower() for h in self.media_allowed_host_suffixes.split(",") if h.strip()]

    def assert_ready(self) -> None:
        for name in ("worker_api_token", "manabi_callback_token"):
            v = getattr(self, name).get_secret_value()
            if len(v) < 32:
                raise RuntimeError(f"{name.upper()} wajib diisi (minimal 32 karakter, buat dengan openssl rand -hex 32)")
        proxy = self.manabi_proxy_secret.get_secret_value()
        if proxy and len(proxy) < 32:
            raise RuntimeError("MANABI_PROXY_SECRET minimal 32 karakter (sama dengan PROXY_SHARED_SECRET backend)")
        if self.worker_api_token.get_secret_value() == self.manabi_callback_token.get_secret_value():
            raise RuntimeError("WORKER_API_TOKEN dan MANABI_CALLBACK_TOKEN tidak boleh sama")
        if not self.manabi_base_url.startswith("https://") and not self.allow_insecure_http:
            raise RuntimeError("MANABI_BASE_URL wajib https://")


@lru_cache
def get_remote_settings() -> RemoteSettings:
    return RemoteSettings()
