"""Lapisan AI terpusat MANABI. SEMUA fitur memanggil model lewat get_provider():

- satu sumber key dan provider: key terenkripsi dari Setting admin (lalu env), provider pilihan admin;
- transkripsi audio memakai provider yang sama (Awan AI: /audio/transcriptions dengan key yang sama), kecuali admin
  memilih Gemini khusus transkripsi di Setting;
- setiap panggilan tercatat (app/ai/metering.py) tanpa menyimpan key atau isi.
"""
from functools import lru_cache

from app.ai.metering import MeteredProvider, ai_context  # noqa: F401
from app.ai.providers.base import (  # noqa: F401
    AI_NOT_CONFIGURED_MSG, Attachment, LLMProvider, LLMProviderError, LLMUsage, NotConfiguredProvider,
)
from app.core.config import get_settings

AUDIO_PROVIDERS = ("gemini", "openai", "mock")


@lru_cache(maxsize=8)
def _build(name: str, key: str, base_url: str = "", model: str = "", transcribe_model: str = "") -> "LLMProvider":
    s = get_settings()
    if name == "gemini":
        from app.ai.providers.gemini import GeminiProvider
        # AI_MODEL berlaku untuk Gemini/Anthropic (cara lama). Provider OpenAI-compatible punya model sendiri.
        return MeteredProvider(GeminiProvider(key, model or s.ai_model, s.ai_fallback_model, s.ai_timeout_seconds))
    if name == "mock":
        from app.ai.providers.mock import MockProvider
        return MeteredProvider(MockProvider())
    if name == "anthropic":
        from app.ai.providers.anthropic import AnthropicProvider
        return MeteredProvider(AnthropicProvider(key, s.ai_model, s.ai_timeout_seconds, effort=s.ai_effort))
    if name == "openai":
        from app.ai.providers.openai import OpenAICompatProvider
        return MeteredProvider(OpenAICompatProvider(key, model or None, base_url or None, s.ai_timeout_seconds,
                                                    transcribe_model=transcribe_model or None))
    return NotConfiguredProvider()


def _for(name: str) -> "LLMProvider":
    s = get_settings()
    key = (s.ai_key(name) or "") if name in ("gemini", "anthropic", "openai") else ""
    if name == "openai":
        from app.services import ai_keys
        cfg = ai_keys.openai_config()
        return _build(name, key, cfg["base_url"], cfg["model"], cfg["transcribe_model"])
    # Gemini yang dipakai sebagai cadangan audio tidak boleh memakai AI_MODEL milik provider lain
    model = ""
    if name == "gemini" and s.resolved_ai_provider != "gemini" and s.ai_provider == "auto":
        from app.ai.providers.gemini import DEFAULT_MODEL
        model = DEFAULT_MODEL
    return _build(name, key, "", model)


def get_provider(capability: str | None = None) -> "LLMProvider":
    """Provider aktif. capability="audio": provider transkripsi (default sama dengan provider aktif; Gemini hanya bila
    admin memilihnya khusus transkripsi dan key Gemini ada). Key dibaca ulang tanpa restart."""
    s = get_settings()
    name = s.resolved_ai_provider
    if capability == "audio":
        from app.services import ai_keys
        if ai_keys.transcribe_provider() == "gemini" and s.ai_key("gemini"):
            name = "gemini"
    return _for(name)


def _clear() -> None:
    from app.services import ai_keys
    ai_keys.invalidate()


get_provider.cache_clear = _clear  # type: ignore[attr-defined]  # kompatibel dengan test lama
