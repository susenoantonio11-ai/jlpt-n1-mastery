from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, SecretStr

Provider = Literal["gemini", "anthropic"]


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
    keys: list[AIKeyStatus]


class AIKeyIn(BaseModel):
    # SecretStr: nilai tidak ikut repr/log. Validasi format dilakukan di service (pesan tanpa isi key).
    api_key: SecretStr = Field(min_length=1, max_length=400)
    verify: bool = True


class AIKeyVerifyOut(BaseModel):
    ok: bool
    message: str
