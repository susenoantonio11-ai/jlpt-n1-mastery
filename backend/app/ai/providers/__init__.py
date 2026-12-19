from functools import lru_cache

from app.ai.providers.base import (  # noqa: F401
    Attachment, LLMProvider, LLMProviderError, LLMUsage, NotConfiguredProvider,
)
from app.core.config import get_settings


@lru_cache(maxsize=8)
def _build(name: str, key: str, base_url: str = "", model: str = "") -> "LLMProvider":
    s = get_settings()
    if name == "gemini":
        from app.ai.providers.gemini import GeminiProvider
        return GeminiProvider(key, s.ai_model, s.ai_fallback_model, s.ai_timeout_seconds)
    if name == "mock":
        from app.ai.providers.mock import MockProvider
        return MockProvider()
    if name == "anthropic":
        from app.ai.providers.anthropic import AnthropicProvider
        return AnthropicProvider(key, s.ai_model, s.ai_timeout_seconds, effort=s.ai_effort)
    if name == "openai":
        from app.ai.providers.openai import OpenAICompatProvider
        return OpenAICompatProvider(key, model or None, base_url or None, s.ai_timeout_seconds)
    return NotConfiguredProvider()


def get_provider() -> "LLMProvider":
    """Provider aktif. Key dibaca ulang (Postgres terenkripsi lalu env) sehingga key yang baru diisi admin
    langsung dipakai tanpa restart. Instance dicache per (provider, key)."""
    s = get_settings()
    name = s.resolved_ai_provider
    key = (s.ai_key(name) or "") if name in ("gemini", "anthropic", "openai") else ""
    if name == "openai":
        from app.services import ai_keys
        cfg = ai_keys.openai_config()
        return _build(name, key, cfg["base_url"], cfg["model"])
    return _build(name, key)


def _clear() -> None:
    from app.services import ai_keys
    ai_keys.invalidate()


get_provider.cache_clear = _clear  # type: ignore[attr-defined]  # kompatibel dengan test lama
