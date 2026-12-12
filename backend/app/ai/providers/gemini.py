"""Provider Google Gemini (Generative Language API, REST).

Dipanggil lewat httpx agar dependensi ringan untuk Vercel Function. Output JSON dipaksa lewat
responseMimeType + responseJsonSchema, lalu tetap divalidasi Pydantic. Bila model utama kena batas
(429) dan AI_FALLBACK_MODEL diisi, request diulang sekali dengan model cadangan.
"""
import base64
import json
import logging
import time

import httpx
from pydantic import ValidationError

from app.ai.providers.base import Attachment, LLMProviderError, LLMUsage, T, schema_for

log = logging.getLogger("app.ai.gemini")
API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
UPLOAD_API = "https://generativelanguage.googleapis.com/upload/v1beta/files"
FILES_API = "https://generativelanguage.googleapis.com/v1beta/{name}"
LONG_TIMEOUT = 280  # transkripsi audio panjang; tetap di bawah maxDuration 300 dtk Vercel Function
DEFAULT_MODEL = "gemini-3.6-flash"


class GeminiProvider:
    name = "gemini"

    def __init__(self, api_key: str, model: str | None = None, fallback_model: str | None = None,
                 timeout: int = 120, client: httpx.Client | None = None):
        self._key = api_key
        self.model = model or DEFAULT_MODEL
        self.fallback_model = fallback_model
        self._timeout = timeout
        self._client = client

    def upload_file(self, mime_type: str, data: bytes, display_name: str = "audio") -> str:
        """Upload ke Gemini Files API (resumable, 2 langkah) lalu tunggu status ACTIVE. Return file URI.
        File dihapus otomatis oleh Google setelah 48 jam."""
        client = self._client or httpx.Client(timeout=LONG_TIMEOUT)
        try:
            start = client.post(UPLOAD_API, headers={
                "x-goog-api-key": self._key, "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start",
                "X-Goog-Upload-Header-Content-Length": str(len(data)), "X-Goog-Upload-Header-Content-Type": mime_type,
            }, json={"file": {"display_name": display_name[:100]}})
            url = start.headers.get("x-goog-upload-url")
            if start.status_code >= 400 or not url:
                raise LLMProviderError(f"Gagal menyiapkan upload audio ke AI ({start.status_code}).", code="ai_upload")
            done = client.post(url, headers={"X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize"},
                               content=data)
            if done.status_code >= 400:
                raise LLMProviderError(f"Gagal mengupload audio ke AI ({done.status_code}).", code="ai_upload")
            f = done.json().get("file", {})
            for _ in range(30):
                if f.get("state") in (None, "ACTIVE"):
                    break
                if f.get("state") == "FAILED":
                    raise LLMProviderError("AI gagal memproses file audio.", code="ai_upload")
                time.sleep(2)
                f = client.get(FILES_API.format(name=f["name"]), headers={"x-goog-api-key": self._key}).json()
            if not f.get("uri"):
                raise LLMProviderError("AI tidak mengembalikan alamat file audio.", code="ai_upload")
            return f["uri"]
        except httpx.HTTPError as e:
            raise LLMProviderError("Tidak bisa mengupload audio ke layanan AI.", retryable=True, code="ai_network") from e
        finally:
            if self._client is None:
                client.close()

    def _post(self, model: str, body: dict, timeout: int | None = None) -> dict:
        client = self._client or httpx.Client(timeout=timeout or self._timeout)
        try:
            r = client.post(API.format(model=model), json=body, headers={"x-goog-api-key": self._key})
        except httpx.TimeoutException as e:
            raise LLMProviderError("AI tidak merespons (timeout). Coba lagi.", retryable=True, code="ai_timeout") from e
        except httpx.HTTPError as e:
            raise LLMProviderError("Tidak bisa terhubung ke layanan AI.", retryable=True, code="ai_network") from e
        finally:
            if self._client is None:
                client.close()
        if r.status_code == 429:
            raise LLMProviderError("Batas pemakaian AI gratis tercapai. Tunggu sebentar lalu lanjutkan.",
                                   retryable=True, code="ai_rate_limited")
        if r.status_code in (401, 403):
            raise LLMProviderError("API key AI ditolak. Periksa GEMINI_API_KEY.", code="ai_auth")
        if r.status_code == 404:
            raise LLMProviderError(f"Model AI '{model}' tidak ditemukan. Periksa AI_MODEL.", code="ai_model")
        if r.status_code >= 500:
            raise LLMProviderError("Layanan AI sedang bermasalah. Coba lagi.", retryable=True, code="ai_unavailable")
        if r.status_code >= 400:
            msg = ""
            try:
                msg = r.json().get("error", {}).get("message", "")[:300]
            except ValueError:
                pass
            raise LLMProviderError(f"Permintaan AI ditolak ({r.status_code}). {msg}", code="ai_bad_request")
        return r.json()

    def generate_structured(self, *, system: str, user_content: str, schema: type[T], prompt_version: str,
                            attachments: list[Attachment] | None = None) -> tuple[T, LLMUsage]:
        parts: list[dict] = [{"text": user_content}]
        for a in attachments or []:
            if a.file_uri:
                parts.append({"file_data": {"mime_type": a.mime_type, "file_uri": a.file_uri}})
            else:
                parts.append({"inline_data": {"mime_type": a.mime_type, "data": base64.b64encode(a.data).decode()}})
        timeout = LONG_TIMEOUT if any(a.mime_type.startswith("audio/") for a in attachments or []) else None
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": "application/json",
                "responseJsonSchema": schema_for(schema),
            },
        }
        model = self.model
        start = time.perf_counter()
        try:
            data = self._post(model, body, timeout)
        except LLMProviderError as e:
            if e.code == "ai_rate_limited" and self.fallback_model and self.fallback_model != model:
                model = self.fallback_model
                data = self._post(model, body, timeout)
            else:
                raise
        last_error: Exception | None = None
        for attempt in range(2):
            text = _extract_text(data)
            try:
                obj = schema.model_validate(json.loads(text))
                usage = data.get("usageMetadata", {})
                log.info("gemini model=%s prompt=%s %.1fs in=%s out=%s", model, prompt_version,
                         time.perf_counter() - start, usage.get("promptTokenCount"), usage.get("candidatesTokenCount"))
                return obj, LLMUsage(int(usage.get("promptTokenCount") or 0),
                                     int(usage.get("candidatesTokenCount") or 0), model)
            except (ValueError, ValidationError) as e:
                last_error = e
                if attempt == 0:
                    # Satu kali perbaikan: minta model mengulang dengan JSON yang valid
                    body["contents"] += [
                        {"role": "model", "parts": [{"text": text[:20000]}]},
                        {"role": "user", "parts": [{"text": f"Output tidak valid terhadap skema: {str(e)[:500]}. "
                                                            "Kirim ulang JSON lengkap yang valid saja."}]},
                    ]
                    data = self._post(model, body, timeout)
        raise LLMProviderError("AI mengembalikan format yang tidak valid.", retryable=True, code="ai_invalid_output",
                               details={"error": str(last_error)[:500]})


def _extract_text(data: dict) -> str:
    cands = data.get("candidates") or []
    if not cands:
        reason = (data.get("promptFeedback") or {}).get("blockReason")
        raise LLMProviderError(f"AI tidak memberi jawaban{f' ({reason})' if reason else ''}.", code="ai_blocked")
    c = cands[0]
    if c.get("finishReason") == "MAX_TOKENS":
        raise LLMProviderError("Bagian dokumen terlalu panjang untuk satu permintaan AI.", code="ai_too_long")
    texts = [p.get("text", "") for p in (c.get("content") or {}).get("parts", []) if not p.get("thought")]
    text = "".join(texts).strip()
    if not text:
        raise LLMProviderError("AI mengembalikan respons kosong.", retryable=True, code="ai_empty")
    return text
