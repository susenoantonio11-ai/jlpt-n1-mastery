from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
from typing import List

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    worker_api_token: str = Field(alias="WORKER_API_TOKEN")
    manabi_callback_url: str = Field(alias="MANABI_CALLBACK_URL")
    manabi_callback_token: str = Field(alias="MANABI_CALLBACK_TOKEN")
    media_allowed_hosts: str = Field(default="", alias="MEDIA_ALLOWED_HOSTS")
    max_media_bytes: int = Field(default=5 * 1024**3, alias="MAX_MEDIA_BYTES")
    download_timeout_seconds: int = Field(default=1800, alias="DOWNLOAD_TIMEOUT_SECONDS")
    job_timeout_seconds: int = Field(default=21600, alias="JOB_TIMEOUT_SECONDS")
    temp_dir: str = Field(default="/tmp/manabi-worker", alias="TEMP_DIR")
    redis_url: str = Field(default="redis://redis:6379/0", alias="REDIS_URL")
    whisper_model: str = Field(default="small", alias="WHISPER_MODEL")
    whisper_device: str = Field(default="cpu", alias="WHISPER_DEVICE")
    whisper_compute_type: str = Field(default="int8", alias="WHISPER_COMPUTE_TYPE")
    whisper_beam_size: int = Field(default=5, alias="WHISPER_BEAM_SIZE")
    enable_topic_segmentation: bool = Field(default=True, alias="ENABLE_TOPIC_SEGMENTATION")
    embedding_model: str = Field(default="sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2", alias="EMBEDDING_MODEL")
    topic_similarity_threshold: float = Field(default=0.48, alias="TOPIC_SIMILARITY_THRESHOLD")
    min_topic_segments: int = Field(default=3, alias="MIN_TOPIC_SEGMENTS")
    max_topic_segments: int = Field(default=40, alias="MAX_TOPIC_SEGMENTS")
    celery_concurrency: int = Field(default=1, alias="CELERY_CONCURRENCY")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")

    @property
    def allowed_hosts(self) -> List[str]:
        return [h.strip().lower() for h in self.media_allowed_hosts.split(",") if h.strip()]

settings = Settings()
