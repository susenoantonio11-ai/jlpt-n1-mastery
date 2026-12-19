"""Kontrak provider LLM (vendor-agnostic).

Semua provider mengembalikan objek yang SUDAH lolos validasi skema Pydantic. Teks dokumen dikirim
sebagai DATA di `user_content`/`attachments`, tidak pernah digabung ke `system`, sehingga instruksi
yang tertulis di dalam dokumen tidak diperlakukan sebagai perintah.
"""
from dataclasses import dataclass, field
from typing import Protocol, TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


@dataclass(frozen=True)
class Attachment:
    mime_type: str
    data: bytes = b""
    file_uri: str | None = None  # file yang sudah diupload ke provider (mis. Gemini Files API) untuk audio besar


@dataclass(frozen=True)
class LLMUsage:
    input_tokens: int
    output_tokens: int
    model: str


@dataclass
class LLMProviderError(RuntimeError):
    message: str
    retryable: bool = False
    code: str = "llm_error"
    details: dict = field(default_factory=dict)

    def __str__(self) -> str:
        return self.message


class LLMProvider(Protocol):
    name: str
    model: str

    def generate_structured(self, *, system: str, user_content: str, schema: type[T], prompt_version: str,
                            attachments: list[Attachment] | None = None) -> tuple[T, LLMUsage]:
        ...


AI_NOT_CONFIGURED_MSG = ("Fitur AI belum aktif: API key AI belum diisi. Admin bisa mengisinya di Setting > "
                         "Pengaturan AI (Gemini, Anthropic, atau Awan AI).")
AUDIO_UNSUPPORTED_MSG = ("Provider AI aktif (Anthropic) tidak bisa mentranskripsi audio. Pakai Awan AI / OpenAI-compatible "
                         "atau Gemini untuk transkripsi di Setting > Pengaturan AI, atau Whisper lokal di Choukai Studio.")


class NotConfiguredProvider:
    name = "none"
    model = "none"

    def generate_structured(self, **_: object):
        raise LLMProviderError(AI_NOT_CONFIGURED_MSG, code="ai_not_configured")


def schema_for(model: type[BaseModel]) -> dict:
    """JSON Schema tanpa $ref/$defs (di-inline) karena beberapa API structured output tidak mendukung $ref."""
    raw = model.model_json_schema()
    defs = raw.pop("$defs", {})

    def resolve(node):
        if isinstance(node, dict):
            if "$ref" in node:
                name = node["$ref"].split("/")[-1]
                return resolve(dict(defs[name]))
            out = {}
            for k, v in node.items():
                if k in ("title", "default", "examples"):
                    continue
                out[k] = resolve(v)
            # anyOf [X, null] -> type [X, "null"] agar kompatibel dengan subset JSON Schema provider
            if "anyOf" in out and len(out["anyOf"]) == 2 and {"type": "null"} in out["anyOf"]:
                other = next(x for x in out["anyOf"] if x != {"type": "null"})
                if "type" in other and isinstance(other["type"], str):
                    merged = {**other, "type": [other["type"], "null"]}
                    rest = {k: v for k, v in out.items() if k != "anyOf"}
                    return {**rest, **merged}
            return out
        if isinstance(node, list):
            return [resolve(x) for x in node]
        return node

    return resolve(raw)
