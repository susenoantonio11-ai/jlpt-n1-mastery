"""Lapisan AI terpusat MANABI. SEMUA fitur memanggil model lewat get_provider():

- satu sumber key dan provider: key terenkripsi dari Setting admin (lalu env), provider pilihan admin;
- routing per kemampuan: transkripsi audio butuh Gemini, jadi capability="audio" memakai Gemini bila key-nya ada
  walau provider aktif adalah Anthropic atau Awan AI;
- setiap panggilan tercatat (app/ai/metering.py) tanpa menyimpan key atau isi.
"""
from functools import lru_cache

from app.ai.metering import MeteredProvider, ai_context  # noqa: F401
from app.ai.providers.base import (  # noqa: F401
    AI_NOT_CONFIGURED_MSG, Attachment, LLMProvider, LLMProviderError, LLMUsage, NotConfiguredProvider,
)
from app.core.config import get_settings

AUDIO_PROVIDERS = ("gemini", "mock")


@lru_cache(maxsize=8)
def _build(name: str, key: str, base_url: str = "", model: str = "") -> "LLMProvider":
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
        return MeteredProvider(OpenAICompatProvider(key, model or None, base_url or None, s.ai_timeout_seconds))
    return NotConfiguredProvider()


def _for(name: str) -> "LLMProvider":
    s = get_settings()
    key = (s.ai_key(name) or "") if name in ("gemini", "anthropic", "openai") else ""
    if name == "openai":
        from app.services import ai_keys
        cfg = ai_keys.openai_config()
        return _build(name, key, cfg["base_url"], cfg["model"])
    # Gemini yang dipakai sebagai cadangan audio tidak boleh memakai AI_MODEL milik provider lain
    model = ""
    if name == "gemini" and s.resolved_ai_provider != "gemini" and s.ai_provider == "auto":
        from app.ai.providers.gemini import DEFAULT_MODEL
        model = DEFAULT_MODEL
    return _build(name, key, "", model)


def get_provider(capability: str | None = None) -> "LLMProvider":
    """Provider aktif. capability="audio": provider yang bisa mentranskripsi audio (Gemini), bila tersedia.
    Key dibaca ulang (Postgres terenkripsi lalu env) sehingga key baru langsung dipakai tanpa restart."""
    s = get_settings()
    name = s.resolved_ai_provider
    if capability == "audio" and name not in AUDIO_PROVIDERS and s.ai_key("gemini"):
        name = "gemini"
    return _for(name)


def _clear() -> None:
    from app.services import ai_keys
    ai_keys.invalidate()


get_provider.cache_clear = _clear  # type: ignore[attr-defined]  # kompatibel dengan test lama
