"""API key AI: dibaca dari Postgres (terenkripsi, diisi admin) lalu env. Plaintext hanya hidup di memori proses.

Aturan:
- Key tidak pernah dikembalikan oleh API, ditulis ke log, atau masuk audit log. Yang tampil hanya 4 karakter terakhir.
- Cache per proses 15 detik agar tidak query DB setiap panggilan. Proses lain (WEB_CONCURRENCY > 1) melihat key
  baru paling lambat 15 detik setelah disimpan.
"""
import logging
import re
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import secret_box
from app.core.config import get_settings

log = logging.getLogger("app.ai_keys")

PROVIDERS = ("gemini", "anthropic")
_TTL = 15.0
_lock = threading.Lock()
_cache: tuple[float, dict[str, str]] | None = None
_KEY_RE = re.compile(r"^[A-Za-z0-9_\-\.]{20,300}$")


def secret_name(provider: str) -> str:
    return f"ai.{provider}_api_key"


def _env_key(provider: str) -> str:
    v = getattr(get_settings(), f"{provider}_api_key", None)
    return v.get_secret_value().strip() if v else ""


def _load_db() -> dict[str, str]:
    from app.db.session import SessionLocal
    from app.models import AppSecret
    out: dict[str, str] = {}
    try:
        with SessionLocal() as db:
            rows = db.scalars(select(AppSecret).where(AppSecret.name.in_([secret_name(p) for p in PROVIDERS])))
            for row in rows:
                try:
                    out[row.name] = secret_box.decrypt(row.ciphertext)
                except secret_box.SecretDecryptError:
                    log.error("API key %s tidak bisa didekripsi (master key berubah?). Isi ulang lewat Pengaturan AI.",
                              row.name)
    except Exception as e:  # DB belum siap / tabel belum ada: tetap jalan dengan key env
        log.warning("Gagal membaca app_secrets: %s", type(e).__name__)
    return out


def _db_keys() -> dict[str, str]:
    global _cache
    now = time.monotonic()
    with _lock:
        if _cache is not None and now - _cache[0] < _TTL:
            return _cache[1]
    keys = _load_db()
    with _lock:
        _cache = (now, keys)
    return keys


def invalidate() -> None:
    global _cache
    with _lock:
        _cache = None
    from app.ai.providers import _build
    _build.cache_clear()


def effective_key(provider: str) -> str | None:
    return _db_keys().get(secret_name(provider)) or _env_key(provider) or None


@dataclass
class KeyStatus:
    provider: str
    configured: bool
    source: str | None  # database | environment | None
    last4: str | None
    updated_at: datetime | None
    updated_by_name: str | None
    decrypt_ok: bool


def status(db: Session) -> list[KeyStatus]:
    from app.models import AppSecret, User
    rows = {r.name: r for r in db.scalars(select(AppSecret).where(
        AppSecret.name.in_([secret_name(p) for p in PROVIDERS])))}
    out = []
    for p in PROVIDERS:
        row = rows.get(secret_name(p))
        if row is not None:
            try:
                secret_box.decrypt(row.ciphertext)
                ok = True
            except secret_box.SecretDecryptError:
                ok = False
            who = db.get(User, row.updated_by) if row.updated_by else None
            out.append(KeyStatus(p, ok, "database", row.last4, row.updated_at, who.display_name if who else None, ok))
            continue
        env = _env_key(p)
        out.append(KeyStatus(p, bool(env), "environment" if env else None, env[-4:] if env else None, None, None, True))
    return out


def validate_format(value: str) -> str:
    v = value.strip()
    if not _KEY_RE.match(v):
        raise ValueError("Format API key tidak valid (20 sampai 300 karakter huruf, angka, '-', '_' atau '.').")
    return v


def save(db: Session, provider: str, value: str, user_id: uuid.UUID | None) -> None:
    from app.models import AppSecret
    from app.services import audit
    if provider not in PROVIDERS:
        raise ValueError("Provider tidak dikenal")
    v = validate_format(value)
    name = secret_name(provider)
    row = db.get(AppSecret, name)
    if row is None:
        row = AppSecret(name=name)
        db.add(row)
    row.ciphertext = secret_box.encrypt(v)
    row.last4 = v[-4:]
    row.key_id = secret_box.key_id()
    row.updated_by = user_id
    audit.record(db, "ai_key.set", user_id=user_id, entity_type="app_secret", entity_id=name,
                 meta={"provider": provider, "last4": v[-4:], "key_mode": secret_box.key_mode()})


def delete(db: Session, provider: str, user_id: uuid.UUID | None) -> bool:
    from app.models import AppSecret
    from app.services import audit
    row = db.get(AppSecret, secret_name(provider))
    if row is None:
        return False
    db.delete(row)
    audit.record(db, "ai_key.delete", user_id=user_id, entity_type="app_secret", entity_id=row.name,
                 meta={"provider": provider})
    return True


def verify(provider: str, value: str | None = None, timeout: float = 15.0) -> tuple[bool, str]:
    """Uji key ke API provider tanpa memakai token generasi (daftar model). Key dikirim lewat header, bukan URL."""
    key = value or effective_key(provider)
    if not key:
        return False, "Belum ada API key."
    try:
        if provider == "gemini":
            r = httpx.get("https://generativelanguage.googleapis.com/v1beta/models", params={"pageSize": 1},
                          headers={"x-goog-api-key": key}, timeout=timeout)
        elif provider == "anthropic":
            r = httpx.get("https://api.anthropic.com/v1/models", params={"limit": 1},
                          headers={"x-api-key": key, "anthropic-version": "2023-06-01"}, timeout=timeout)
        else:
            return False, "Provider tidak dikenal."
    except httpx.HTTPError as e:
        return False, f"Tidak bisa menghubungi provider ({type(e).__name__})."
    if r.status_code == 200:
        return True, "API key valid dan diterima provider."
    if r.status_code in (400, 401, 403):
        return False, f"API key ditolak provider (HTTP {r.status_code})."
    if r.status_code == 429:
        return True, "API key diterima tetapi sedang kena batas kuota (HTTP 429)."
    return False, f"Provider membalas HTTP {r.status_code}."
