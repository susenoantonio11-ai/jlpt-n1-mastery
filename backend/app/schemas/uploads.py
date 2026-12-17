from typing import Literal

from pydantic import BaseModel, Field


class PresignIn(BaseModel):
    scope: Literal["media", "document"]
    filename: str = Field(min_length=1, max_length=255)
    size_bytes: int = Field(gt=0)


class PresignOut(BaseModel):
    """Form POST bertanda tangan ke object storage. Browser mengirim `fields` + file (field terakhir) ke `url`."""
    url: str
    fields: dict[str, str]
    key: str
    expires_in: int
    max_bytes: int
