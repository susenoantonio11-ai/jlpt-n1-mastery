from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, SecretStr

Provider = Literal["gemini", "anthropic", "openai"]


class AIKeyStatus(BaseModel):
    provider: Provider
    configured: bool
    source: Literal["database", "environment"] | None
    last4: str | None
    updated_at: datetime | None
    updated_by_name: str | None
    decrypt_ok: bool


class AIKeysOut(BaseModel):
    active_provider: str
    active_model: str | None
    encryption: Literal["dedicated", "derived"]
    preferred_provider: Provider | None  # pilihan admin untuk mode auto, None = urutan Gemini, Anthropic, OpenAI
    provider_locked: bool  # AI_PROVIDER di env server bukan auto: pilihan admin diabaikan
    openai_base_url: str  # gateway OpenAI-compatible (default Awan AI)
    openai_model: str
    openai_transcribe_model: str
    openai_model_overrides: dict[str, str]
    model_groups: dict[str, str]
    transcribe_provider: Literal["whisper", "gemini", "active"]
    keys: list[AIKeyStatus]


class AIKeyIn(BaseModel):
    # SecretStr: nilai tidak ikut repr/log. Validasi format dilakukan di service (pesan tanpa isi key).
    api_key: SecretStr = Field(min_length=1, max_length=400)
    verify: bool = True


class PreferredIn(BaseModel):
    provider: Provider | None


class OpenAIConfigIn(BaseModel):
    base_url: str | None = Field(default=None, max_length=300)  # kosong = default (env lalu Awan AI)
    model: str | None = Field(default=None, max_length=120)
    transcribe_model: str | None = Field(default=None, max_length=120)
    # None = tidak diubah. Dict kosong = hapus semua override.
    model_overrides: dict[str, str] | None = None


class TranscribeIn(BaseModel):
    provider: Literal["whisper", "gemini", "active"]


class AIKeyVerifyOut(BaseModel):
    ok: bool
    message: str


class AIUsageRow(BaseModel):
    purpose: str
    provider: str
    model: str
    calls: int
    errors: int
    input_tokens: int
    output_tokens: int


class AIUsageOut(BaseModel):
    days: int
    rows: list[AIUsageRow]


class ModelListOut(BaseModel):
    ok: bool
    models: list[str]
    message: str
