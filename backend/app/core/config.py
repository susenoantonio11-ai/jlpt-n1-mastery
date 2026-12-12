"""Konfigurasi aplikasi. Semua nilai sensitif dibaca dari environment variable."""
from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "JLPT N1 Mastery API"
    environment: Literal["development", "test", "production"] = "development"
    debug: bool = False
    api_v1_prefix: str = "/api/v1"

    database_url: str = Field(
        default="postgresql+psycopg://jlpt:jlpt_dev_password@localhost:5432/jlpt_n1",
        description="SQLAlchemy URL. Ganti di production.",
    )

    # Auth
    jwt_secret_key: SecretStr = Field(default=SecretStr("dev-only-change-me-please-32bytes-min"))
    jwt_algorithm: str = "HS256"
    access_token_ttl_minutes: int = 15
    refresh_token_ttl_days: int = 7
    cookie_secure: bool = False  # True di production (HTTPS)
    cookie_domain: str | None = None

    # CORS (hanya diperlukan bila frontend tidak memakai rewrite/proxy Next.js)
    cors_origins: list[str] = ["http://localhost:3000"]

    # Rate limiting
    rate_limit_default: str = "120/minute"
    rate_limit_auth: str = "10/minute"

    # AI provider (Phase 3 dan 4). Kosong = provider belum dikonfigurasi.
    ai_provider: Literal["none", "anthropic", "mock"] = "none"
    ai_model: str = "claude-opus-5-5"
    anthropic_api_key: SecretStr | None = None

    # Storage (Phase 3)
    storage_backend: Literal["local", "s3"] = "local"
    storage_local_dir: str = "./storage"
    max_upload_mb: int = 25

    @field_validator("jwt_secret_key")
    @classmethod
    def _secret_length(cls, v: SecretStr) -> SecretStr:
        if len(v.get_secret_value()) < 32:
            raise ValueError("JWT_SECRET_KEY minimal 32 karakter")
        return v

    def assert_production_safe(self) -> None:
        if self.environment == "production":
            if self.jwt_secret_key.get_secret_value().startswith("dev-only"):
                raise RuntimeError("JWT_SECRET_KEY default tidak boleh dipakai di production")
            if not self.cookie_secure:
                raise RuntimeError("COOKIE_SECURE harus true di production")


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.assert_production_safe()
    return s
