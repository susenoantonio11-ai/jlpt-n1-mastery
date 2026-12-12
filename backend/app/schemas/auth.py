import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.models.enums import UserRole


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)

    @field_validator("password")
    @classmethod
    def _strength(cls, v: str) -> str:
        if not any(c.isalpha() for c in v) or not any(c.isdigit() for c in v):
            raise ValueError("Password harus mengandung huruf dan angka")
        return v

    @field_validator("display_name")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Nama tidak boleh kosong")
        return v


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    # False = cookie sesi (hilang saat browser ditutup). Default True agar klien lama tetap sama perilakunya.
    remember: bool = True


class UserSettingsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    ui_language: str
    theme: str
    show_furigana: bool
    daily_question_target: int
    timezone: str
    target_exam_date: date | None


class UserSettingsUpdate(BaseModel):
    ui_language: str | None = Field(default=None, pattern="^(id|en)$")
    theme: str | None = Field(default=None, pattern="^(light|dark|system)$")
    show_furigana: bool | None = None
    daily_question_target: int | None = Field(default=None, ge=1, le=500)
    timezone: str | None = Field(default=None, max_length=64)
    target_exam_date: date | None = None

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        if v is None:
            return v
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError) as e:
            raise ValueError("Zona waktu tidak dikenal") from e
        return v


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    email: EmailStr
    display_name: str
    role: UserRole
    is_demo: bool
    created_at: datetime
    settings: UserSettingsOut | None = None
