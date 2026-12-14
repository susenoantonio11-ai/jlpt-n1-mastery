"""Konfigurasi worker dari environment variable (lihat backend/.env.worker.example)."""
import socket
from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class WorkerSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env.worker", env_file_encoding="utf-8", extra="ignore",
                                      env_ignore_empty=True)

    worker_id: str = Field(default_factory=lambda: f"{socket.gethostname()}"[:60])
    # Model yang dilayani worker ini. Job dengan model lain dibiarkan untuk worker lain.
    worker_models: str = "small,medium"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    whisper_cpu_threads: int = 0          # 0 = otomatis
    whisper_beam_size: int = 5
    model_cache_dir: str | None = None    # mis. /models (volume Docker)
    embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"

    chunk_seconds: float = 600.0          # target panjang chunk (dipotong di tengah jeda)
    vad_min_silence_ms: int = 500
    language_window_seconds: float = 30.0  # mode auto: deteksi bahasa per ~30 dtk ucapan (audio campuran)
    audio_normalize: str = "auto"         # off | on | auto
    max_media_seconds: float = 4 * 3600   # tolak media lebih dari 4 jam

    poll_seconds: float = 5.0
    stale_seconds: int = 900              # heartbeat lebih lama dari ini = worker dianggap mati
    min_free_ram_mb: int = 512            # sisa RAM minimal di luar kebutuhan model sebelum klaim job
    tmp_dir: str = "/tmp/manabi-worker"
    tmp_max_age_hours: float = 6.0
    log_level: str = "INFO"

    # Segmentasi topik (pengaman, bukan aturan utama)
    topic_window: int = 4
    topic_depth_std_factor: float = 0.5
    topic_min_depth: float = 0.10
    topic_min_seconds: float = 90.0
    topic_max_seconds: float = 1200.0

    @property
    def models(self) -> list[str]:
        return [m.strip() for m in self.worker_models.split(",") if m.strip()]


@lru_cache
def get_worker_settings() -> WorkerSettings:
    return WorkerSettings()
