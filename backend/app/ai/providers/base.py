"""Kontrak provider LLM (vendor-agnostic).

STATUS PHASE 1: hanya antarmuka. Belum ada endpoint yang memanggil LLM. Implementasi nyata
(AnthropicProvider via SDK resmi `anthropic`, structured output, validasi Pydantic) dijadwalkan
di Phase 3 (ekstraksi) dan Phase 4 (pengayaan).
"""
from dataclasses import dataclass
from typing import Protocol, TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


@dataclass(frozen=True)
class LLMUsage:
    input_tokens: int
    output_tokens: int
    model: str


class LLMProviderError(RuntimeError):
    pass


class LLMProvider(Protocol):
    name: str

    def generate_structured(self, *, system: str, user_content: str, schema: type[T],
                            prompt_version: str) -> tuple[T, LLMUsage]:
        """Hasil wajib lolos validasi `schema`. Teks dokumen dikirim di `user_content` sebagai DATA
        (dibungkus tag), tidak pernah digabung ke `system`."""
        ...


class NotConfiguredProvider:
    name = "none"

    def generate_structured(self, **_: object):
        raise LLMProviderError("AI provider belum dikonfigurasi (AI_PROVIDER=none)")


def get_provider(provider_name: str) -> LLMProvider:
    if provider_name == "none":
        return NotConfiguredProvider()
    raise LLMProviderError(f"Provider '{provider_name}' belum diimplementasikan di Phase 1")
