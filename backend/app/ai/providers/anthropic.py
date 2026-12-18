"""Provider Anthropic Claude (opsional, berbayar). Memakai SDK resmi `anthropic` dengan structured output."""
import base64
import logging

import anthropic

from app.ai.providers.base import Attachment, LLMProviderError, LLMUsage, T

log = logging.getLogger("app.ai.anthropic")
DEFAULT_MODEL = "claude-opus-5-5"


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, api_key: str, model: str | None = None, timeout: int = 120, effort: str = "high"):
        self.model = model or DEFAULT_MODEL
        self.effort = effort
        self._client = anthropic.Anthropic(api_key=api_key, timeout=float(timeout))

    def generate_structured(self, *, system: str, user_content: str, schema: type[T], prompt_version: str,
                            attachments: list[Attachment] | None = None) -> tuple[T, LLMUsage]:
        content: list[dict] = []
        for a in attachments or []:
            if a.mime_type.startswith("audio/"):
                raise LLMProviderError("Provider AI ini belum mendukung transkripsi audio. Pakai Gemini.",
                                       code="ai_unsupported")
            data = base64.standard_b64encode(a.data).decode()
            if a.mime_type == "application/pdf":
                content.append({"type": "document", "source": {"type": "base64", "media_type": a.mime_type, "data": data}})
            else:
                content.append({"type": "image", "source": {"type": "base64", "media_type": a.mime_type, "data": data}})
        content.append({"type": "text", "text": user_content})
        try:
            resp = self._client.messages.parse(
                model=self.model, max_tokens=16000, system=system,
                messages=[{"role": "user", "content": content}],
                output_format=schema, output_config={"effort": self.effort},
            )
        except anthropic.RateLimitError as e:
            raise LLMProviderError("Batas pemakaian AI tercapai. Coba lagi nanti.", retryable=True,
                                   code="ai_rate_limited") from e
        except anthropic.AuthenticationError as e:
            raise LLMProviderError("API key Anthropic ditolak.", code="ai_auth") from e
        except anthropic.NotFoundError as e:
            raise LLMProviderError(f"Model '{self.model}' tidak ditemukan.", code="ai_model") from e
        except anthropic.APIStatusError as e:
            raise LLMProviderError(f"Permintaan AI gagal ({e.status_code}).", retryable=e.status_code >= 500,
                                   code="ai_bad_request") from e
        except anthropic.APIConnectionError as e:
            raise LLMProviderError("Tidak bisa terhubung ke layanan AI.", retryable=True, code="ai_network") from e
        if resp.stop_reason == "refusal":
            raise LLMProviderError("AI menolak memproses bagian ini.", code="ai_blocked")
        if resp.stop_reason == "max_tokens" or resp.parsed_output is None:
            raise LLMProviderError("Output AI terpotong atau tidak valid.", retryable=True, code="ai_invalid_output")
        return resp.parsed_output, LLMUsage(resp.usage.input_tokens, resp.usage.output_tokens, self.model)
