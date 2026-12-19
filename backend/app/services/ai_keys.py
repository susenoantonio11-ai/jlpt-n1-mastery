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

PROVIDERS = ("gemini", "anthropic", "openai")
PREFERRED = "ai.preferred_provider"  # pilihan admin untuk mode auto (bukan rahasia, tetap disimpan terenkripsi)
OPENAI_BASE = "ai.openai_base_url"
OPENAI_MODEL = "ai.openai_model"
OPENAI_TRANSCRIBE_MODEL = "ai.openai_transcribe_model"
TRANSCRIBE_PROVIDER = "ai.transcribe_provider"  # active (default, key yang sama) | gemini
OPENAI_MODEL_OVERRIDES = "ai.openai_model_overrides"  # JSON {grup fitur: model}
_CONFIG_NAMES = [PREFERRED, OPENAI_BASE, OPENAI_MODEL, OPENAI_TRANSCRIBE_MODEL, TRANSCRIBE_PROVIDER,
                 OPENAI_MODEL_OVERRIDES]

# Grup fitur untuk model per fitur (provider OpenAI-compatible). purpose dari ai_context -> grup.
MODEL_GROUPS = {
    "extract": "Content Studio: ekstraksi soal dan grammar (butuh model vision)",
    "tutor": "Manabi Sensei",
    "mock_analysis": "Analisis Mock Exam",
    "learning": "Penjelasan soal, AI Assistant, Grammar/Kanji Library, Collect, terjemahan",
    "transcribe_format": "Merapikan hasil transkripsi audio",
}
_PURPOSE_GROUP = {
    "content_studio_extract": "extract", "grammar_extract": "extract", "grammar_enrich": "extract",
    "tutor": "tutor", "mock_analysis": "mock_analysis", "transcribe": "transcribe_format",
    "enrich": "learning", "assist": "learning", "grammar_assist": "learning", "kanji": "learning",
    "collect": "learning", "vocab_translate": "learning", "kanji_translate": "learning",
}
_models_cache: tuple[float, str, list[str]] | None = None
# PNG 16x16 merah polos, untuk menguji apakah model di gateway OpenAI-compatible menerima gambar
_PROBE_PNG = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGP4z8BAEiJN9aiGUQ1DSgMAkPn/Afnh+ngAAAAASUVORK5CYII="
_TTL = 15.0
_lock = threading.Lock()
_cache: tuple[float, dict[str, str]] | None = None
_KEY_RE = re.compile(r"^[A-Za-z0-9_\-\.]{20,400}$")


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
            rows = db.scalars(select(AppSecret).where(AppSecret.name.in_([secret_name(p) for p in PROVIDERS] + _CONFIG_NAMES)))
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


def preferred_provider() -> str | None:
    v = _db_keys().get(PREFERRED)
    return v if v in PROVIDERS else None


def openai_config() -> dict[str, str]:
    """Base URL dan model provider OpenAI-compatible: pengaturan admin, lalu env, lalu default Awan AI."""
    from app.ai.providers.openai import DEFAULT_BASE_URL, DEFAULT_MODEL, DEFAULT_TRANSCRIBE_MODEL
    s = get_settings()
    db = _db_keys()
    return {"base_url": (db.get(OPENAI_BASE) or s.openai_base_url or DEFAULT_BASE_URL).rstrip("/"),
            "model": db.get(OPENAI_MODEL) or s.openai_model or DEFAULT_MODEL,
            "transcribe_model": db.get(OPENAI_TRANSCRIBE_MODEL) or DEFAULT_TRANSCRIBE_MODEL}


def model_overrides() -> dict[str, str]:
    import json
    raw = _db_keys().get(OPENAI_MODEL_OVERRIDES)
    try:
        d = json.loads(raw) if raw else {}
    except ValueError:
        return {}
    return {k: v for k, v in d.items() if k in MODEL_GROUPS and isinstance(v, str) and v}


def model_for(purpose: str | None, default: str) -> str:
    """Model untuk satu panggilan: override grup fitur bila diatur admin, selain itu model utama."""
    group = _PURPOSE_GROUP.get(purpose or "")
    return model_overrides().get(group, default) if group else default


def set_model_overrides(db: Session, overrides: dict[str, str], user_id: uuid.UUID | None) -> None:
    import json
    from app.services import audit
    clean = {k: v.strip() for k, v in overrides.items() if k in MODEL_GROUPS and v and v.strip()}
    _put_config(db, OPENAI_MODEL_OVERRIDES, json.dumps(clean) if clean else None, user_id)
    audit.record(db, "ai_provider.model_overrides", user_id=user_id, entity_type="app_secret",
                 entity_id=OPENAI_MODEL_OVERRIDES, meta=clean)


def list_openai_models(force: bool = False) -> tuple[bool, list[str], str]:
    """Daftar model langsung dari {base_url}/models dengan key tersimpan (cache 5 menit). Tidak menebak nama."""
    global _models_cache
    cfg = openai_config()
    key = effective_key("openai")
    if not key:
        return False, [], "Isi API key Awan AI / OpenAI-compatible dulu."
    now = time.monotonic()
    if not force and _models_cache and _models_cache[1] == cfg["base_url"] and now - _models_cache[0] < 300:
        return True, _models_cache[2], ""
    try:
        r = httpx.get(f"{cfg['base_url']}/models", headers={"Authorization": f"Bearer {key}"}, timeout=15)
    except httpx.HTTPError as e:
        return False, [], f"Tidak bisa menghubungi {cfg['base_url']} ({type(e).__name__})."
    if r.status_code != 200:
        return False, [], f"{cfg['base_url']}/models membalas HTTP {r.status_code}."
    try:
        ids = sorted({str(m.get("id")) for m in r.json().get("data") or [] if m.get("id")})
    except ValueError:
        return False, [], "Format daftar model tidak dikenali."
    _models_cache = (now, cfg["base_url"], ids)
    return True, ids, ""


def transcribe_provider() -> str:
    """whisper (default, lokal di AI Worker, tanpa kunci) | gemini (opt-in admin)."""
    return "gemini" if _db_keys().get(TRANSCRIBE_PROVIDER) == "gemini" else "whisper"


def _put_config(db: Session, name: str, value: str | None, user_id: uuid.UUID | None) -> None:
    from app.models import AppSecret
    row = db.get(AppSecret, name)
    if not value:
        if row is not None:
            db.delete(row)
        return
    if row is None:
        row = AppSecret(name=name)
        db.add(row)
    row.ciphertext = secret_box.encrypt(value)
    row.last4 = ""
    row.key_id = secret_box.key_id()
    row.updated_by = user_id


def set_transcribe_provider(db: Session, provider: str, user_id: uuid.UUID | None) -> None:
    from app.services import audit
    provider = "whisper" if provider == "active" else provider  # nilai lama
    if provider not in ("whisper", "gemini"):
        raise ValueError("Pilihan transkripsi tidak dikenal")
    _put_config(db, TRANSCRIBE_PROVIDER, None if provider == "whisper" else provider, user_id)
    audit.record(db, "ai_provider.transcribe", user_id=user_id, entity_type="app_secret", entity_id=TRANSCRIBE_PROVIDER,
                 meta={"provider": provider})


def validate_base_url(url: str) -> str:
    from urllib.parse import urlparse
    u = url.strip().rstrip("/")
    p = urlparse(u)
    if p.scheme != "https" or not p.hostname or "." not in p.hostname or p.username or p.password:
        raise ValueError("Base URL harus https://domain/... tanpa user:password, mis. https://my.awan.co.id/api/v1")
    if len(u) > 300:
        raise ValueError("Base URL terlalu panjang")
    return u


def set_openai_config(db: Session, base_url: str | None, model: str | None, user_id: uuid.UUID | None,
                      transcribe_model: str | None = None) -> None:
    from app.services import audit
    for name, value in ((OPENAI_BASE, base_url), (OPENAI_MODEL, model), (OPENAI_TRANSCRIBE_MODEL, transcribe_model)):
        _put_config(db, name, value, user_id)
    audit.record(db, "ai_provider.openai_config", user_id=user_id, entity_type="app_secret", entity_id=OPENAI_BASE,
                 meta={"base_url": base_url or None, "model": model or None, "transcribe_model": transcribe_model or None})


def set_preferred(db: Session, provider: str | None, user_id: uuid.UUID | None) -> None:
    from app.models import AppSecret
    from app.services import audit
    row = db.get(AppSecret, PREFERRED)
    if provider is None:
        if row is not None:
            db.delete(row)
    else:
        if provider not in PROVIDERS:
            raise ValueError("Provider tidak dikenal")
        if row is None:
            row = AppSecret(name=PREFERRED)
            db.add(row)
        row.ciphertext = secret_box.encrypt(provider)
        row.last4 = ""
        row.key_id = secret_box.key_id()
        row.updated_by = user_id
    audit.record(db, "ai_provider.prefer", user_id=user_id, entity_type="app_secret", entity_id=PREFERRED,
                 meta={"provider": provider or "auto"})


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
        elif provider == "openai":
            return _verify_openai_compat(key, timeout)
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


def _verify_openai_compat(key: str, timeout: float) -> tuple[bool, str]:
    """Gateway OpenAI-compatible: GET /models bila ada, lalu chat singkat ke model terpilih plus uji gambar kecil."""
    cfg = openai_config()
    base, model = cfg["base_url"], cfg["model"]
    h = {"Authorization": f"Bearer {key}"}
    try:
        r = httpx.get(f"{base}/models", headers=h, timeout=timeout)
        if r.status_code in (401, 403):
            return False, f"API key ditolak oleh {base} (HTTP {r.status_code})."
        chat = httpx.post(f"{base}/chat/completions", headers=h, timeout=timeout * 2, json={
            "model": model, "max_tokens": 5, "messages": [{"role": "user", "content": "Balas: OK"}]})
    except httpx.HTTPError as e:
        return False, f"Tidak bisa menghubungi {base} ({type(e).__name__})."
    if chat.status_code in (401, 403):
        return False, f"API key ditolak oleh {base} (HTTP {chat.status_code})."
    if chat.status_code == 404:
        return False, f"Model '{model}' atau endpoint tidak ditemukan di {base} (HTTP 404)."
    if chat.status_code == 402:
        return False, "API key diterima tetapi saldo token habis (HTTP 402)."
    if chat.status_code == 429:
        return True, "API key diterima tetapi sedang kena batas pemakaian (HTTP 429)."
    if chat.status_code != 200:
        return False, f"{base} membalas HTTP {chat.status_code} untuk model '{model}'."
    vision = probe_vision(key, base, model, timeout)
    note = {True: "Model menerima gambar, mode AI untuk PDF scan bisa dipakai.",
            False: "PERHATIAN: model ini menolak input gambar, jadi hanya halaman teks yang bisa diproses AI. "
                   "Pilih model yang mendukung vision.",
            None: "Dukungan gambar belum bisa dipastikan."}[vision]
    audio = probe_audio(key, base, cfg["transcribe_model"], timeout)
    anote = {True: f"Transkripsi audio ({cfg['transcribe_model']}) tersedia dengan key yang sama.",
             False: f"Layanan ini TIDAK menyediakan transkripsi audio dengan model '{cfg['transcribe_model']}'. "
                    "Transkripsi Choukai tetap bisa memakai Whisper lokal di server.",
             None: "Dukungan transkripsi audio belum bisa dipastikan."}[audio]
    return True, f"API key valid untuk model '{model}'. {note} {anote}"


def _silent_wav(seconds: float = 1.0, rate: int = 16000) -> bytes:
    import io
    import wave
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x00\x00" * int(seconds * rate))
    return buf.getvalue()


def probe_audio(key: str, base: str, model: str, timeout: float = 15.0) -> bool | None:
    """Kirim 1 detik hening ke /audio/transcriptions: 200 = didukung, 404/405 atau model ditolak = tidak."""
    try:
        r = httpx.post(f"{base}/audio/transcriptions", headers={"Authorization": f"Bearer {key}"},
                       files={"file": ("probe.wav", _silent_wav(), "audio/wav")},
                       data={"model": model, "response_format": "json"}, timeout=timeout * 2)
    except httpx.HTTPError:
        return None
    if r.status_code == 200:
        return True
    if r.status_code in (400, 404, 405, 415, 422):
        return False
    return None


def probe_vision(key: str, base: str, model: str, timeout: float = 15.0) -> bool | None:
    try:
        r = httpx.post(f"{base}/chat/completions", headers={"Authorization": f"Bearer {key}"}, timeout=timeout * 2,
                       json={"model": model, "max_tokens": 10, "messages": [{"role": "user", "content": [
                           {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{_PROBE_PNG}"}},
                           {"type": "text", "text": "Apa warna gambar ini? Jawab satu kata."}]}]})
    except httpx.HTTPError:
        return None
    if r.status_code == 200:
        return True
    if r.status_code in (400, 415, 422):
        return False
    return None
