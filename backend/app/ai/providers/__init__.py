from functools import lru_cache

from app.ai.providers.base import (  # noqa: F401
    Attachment, LLMProvider, LLMProviderError, LLMUsage, NotConfiguredProvider,
)
from app.core.config import get_settings


@lru_cache
def get_provider() -> "LLMProvider":
    s = get_settings()
    name = s.resolved_ai_provider
    if name == "gemini":
        from app.ai.providers.gemini import GeminiProvider
        return GeminiProvider(s.gemini_api_key.get_secret_value().strip(), s.ai_model, s.ai_fallback_model,
                              s.ai_timeout_seconds)
    if name == "mock":
        from app.ai.providers.mock import MockProvider
        return MockProvider()
    if name == "anthropic":
        from app.ai.providers.anthropic import AnthropicProvider
        return AnthropicProvider(s.anthropic_api_key.get_secret_value().strip(), s.ai_model, s.ai_timeout_seconds,
                                 effort=s.ai_effort)
    return NotConfiguredProvider()
