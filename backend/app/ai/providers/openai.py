"""Provider OpenAI-compatible (Chat Completions). Default: Awan AI (https://my.awan.co.id/api/v1, model sonnet-5).

Dipakai untuk layanan apa pun yang meniru API OpenAI (Awan AI, OpenAI, OpenRouter, dsb.): base URL dan model bisa
diatur admin di Setting. Karena tiap gateway berbeda dukungannya:
- Halaman PDF dirender menjadi PNG (image_url data URL), karena input file PDF jarang didukung gateway.
- Output JSON: coba response_format json_schema, bila ditolak (400) turun ke json_object, lalu ke instruksi di prompt.
  Hasil selalu divalidasi Pydantic dengan satu kali perbaikan.
"""
import base64
import io
import json
import logging
import time

import httpx
from pydantic import ValidationError

from app.ai.providers.base import AUDIO_UNSUPPORTED_MSG, Attachment, LLMProviderError, LLMUsage, T, schema_for

log = logging.getLogger("app.ai.openai_compat")
DEFAULT_BASE_URL = "https://my.awan.co.id/api/v1"
DEFAULT_MODEL = "sonnet-5"
DEFAULT_TRANSCRIBE_MODEL = "whisper-1"
MAX_AUDIO_MB = 25  # batas umum endpoint /audio/transcriptions OpenAI-compatible
_FORMATS = ("json_schema", "json_object", "prompt")


def pdf_page_to_png(data: bytes, max_side: int = 2000) -> bytes:
    import pypdfium2 as pdfium
    pdf = pdfium.PdfDocument(data)
    page = pdf[0]
    w, h = page.get_size()
    img = page.render(scale=min(3.0, max_side / max(w, h, 1))).to_pil().convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


class OpenAICompatProvider:
    name = "openai"

    def __init__(self, api_key: str, model: str | None = None, base_url: str | None = None, timeout: int = 120,
                 client: httpx.Client | None = None, transcribe_model: str | None = None):
        self._key = api_key
        self.model = model or DEFAULT_MODEL
        self.transcribe_model = transcribe_model or DEFAULT_TRANSCRIBE_MODEL
        self.base_url = (base_url or DEFAULT_BASE_URL).rstrip("/")
        self._timeout = timeout
        self._client = client
        self._format = 0  # indeks _FORMATS yang terbukti diterima gateway ini

    def _post(self, body: dict) -> dict:
        client = self._client or httpx.Client(timeout=self._timeout)
        try:
            r = client.post(f"{self.base_url}/chat/completions", json=body,
                            headers={"Authorization": f"Bearer {self._key}"})
        except httpx.TimeoutException as e:
            raise LLMProviderError("AI tidak merespons (timeout). Coba lagi.", retryable=True, code="ai_timeout") from e
        except httpx.HTTPError as e:
            raise LLMProviderError("Tidak bisa terhubung ke layanan AI.", retryable=True, code="ai_network") from e
        finally:
            if self._client is None:
                client.close()
        if r.status_code == 429:
            raise LLMProviderError("Batas pemakaian atau saldo token AI habis. Coba lagi nanti.", retryable=True,
                                   code="ai_rate_limited")
        if r.status_code in (401, 403):
            raise LLMProviderError("API key AI ditolak oleh layanan.", code="ai_auth")
        if r.status_code == 402:
            raise LLMProviderError("Saldo token AI habis. Isi ulang di panel penyedia.", code="ai_quota")
        if r.status_code == 404:
            raise LLMProviderError(f"Model '{self.model}' atau endpoint tidak ditemukan. Periksa base URL dan model.",
                                   code="ai_model")
        if r.status_code >= 500:
            raise LLMProviderError("Layanan AI sedang bermasalah. Coba lagi.", retryable=True, code="ai_unavailable")
        if r.status_code >= 400:
            msg = ""
            try:
                err = r.json().get("error")
                msg = (err.get("message", "") if isinstance(err, dict) else str(err or ""))[:300]
            except ValueError:
                pass
            raise LLMProviderError(f"Permintaan AI ditolak ({r.status_code}). {msg}", code="ai_bad_request",
                                   details={"status": r.status_code})
        return r.json()

    def _model_for_call(self) -> str:
        """Model per fitur (Setting admin) berdasarkan purpose di ai_context, default model utama."""
        try:
            from app.ai.metering import _ctx
            from app.services import ai_keys
            return ai_keys.model_for(_ctx.get().get("purpose"), self.model)
        except Exception:  # noqa: BLE001  (di luar aplikasi, mis. test unit provider)
            return self.model

    def _request(self, messages: list[dict], schema: type[T], model: str | None = None) -> dict:
        js = schema_for(schema)
        while True:
            fmt = _FORMATS[self._format]
            body: dict = {"model": model or self.model, "messages": messages, "temperature": 0.1, "max_tokens": 16000}
            if fmt == "json_schema":
                body["response_format"] = {"type": "json_schema",
                                           "json_schema": {"name": "manabi_output", "schema": js, "strict": False}}
            elif fmt == "json_object":
                body["response_format"] = {"type": "json_object"}
            try:
                return self._post(body)
            except LLMProviderError as e:
                # Gateway tidak mendukung response_format ini: turun satu tingkat (skema tetap ada di system prompt)
                if e.code == "ai_bad_request" and self._format < len(_FORMATS) - 1:
                    log.info("openai_compat %s menolak response_format=%s, turun", self.base_url, fmt)
                    self._format += 1
                    continue
                raise

    def asr(self, mime_type: str, data: bytes, filename: str = "audio") -> list[dict]:
        """Speech-to-text lewat {base}/audio/transcriptions (key yang sama). Return segmen {start,end,text}."""
        if len(data) > MAX_AUDIO_MB * 1024 * 1024:
            raise LLMProviderError(f"Audio lebih dari {MAX_AUDIO_MB} MB. Potong per soal atau per mondai.",
                                   code="audio_too_long")
        ext = {"audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a",
               "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/webm": "webm",
               "audio/flac": "flac"}.get(mime_type, "mp3")
        client = self._client or httpx.Client(timeout=max(self._timeout, 280))
        try:
            r = client.post(f"{self.base_url}/audio/transcriptions", headers={"Authorization": f"Bearer {self._key}"},
                            files={"file": (f"{filename}.{ext}", data, mime_type)},
                            data={"model": self.transcribe_model, "language": "ja", "response_format": "verbose_json",
                                  "timestamp_granularities[]": "segment"})
        except httpx.HTTPError as e:
            raise LLMProviderError("Tidak bisa terhubung ke layanan transkripsi.", retryable=True,
                                   code="ai_network") from e
        finally:
            if self._client is None:
                client.close()
        if r.status_code in (404, 405):
            raise LLMProviderError(
                f"Layanan AI di {self.base_url} tidak menyediakan transkripsi audio (/audio/transcriptions). "
                "Pakai Whisper lokal di Choukai Studio, atau pilih Gemini untuk transkripsi di Setting > Pengaturan AI.",
                code="ai_unsupported")
        if r.status_code in (401, 403):
            raise LLMProviderError("API key ditolak oleh layanan transkripsi.", code="ai_auth")
        if r.status_code == 429:
            raise LLMProviderError("Batas pemakaian transkripsi tercapai. Coba lagi nanti.", retryable=True,
                                   code="ai_rate_limited")
        if r.status_code >= 400:
            raise LLMProviderError(f"Transkripsi audio ditolak ({r.status_code}). Periksa model transkripsi "
                                   f"'{self.transcribe_model}'.", code="ai_bad_request")
        try:
            body = r.json()
        except ValueError:
            return [{"start": 0.0, "end": 0.0, "text": r.text.strip()}]
        segs = [{"start": float(s.get("start") or 0), "end": float(s.get("end") or 0), "text": (s.get("text") or "").strip()}
                for s in body.get("segments") or [] if (s.get("text") or "").strip()]
        return segs or [{"start": 0.0, "end": float(body.get("duration") or 0), "text": (body.get("text") or "").strip()}]

    def generate_structured(self, *, system: str, user_content: str, schema: type[T], prompt_version: str,
                            attachments: list[Attachment] | None = None) -> tuple[T, LLMUsage]:
        audio = [a for a in attachments or [] if a.mime_type.startswith("audio/")]
        if audio:
            # Dua tahap dengan key yang sama: ASR (/audio/transcriptions) lalu model chat merapikan ke skema
            segs = []
            for a in audio:
                segs += self.asr(a.mime_type, a.data)
            asr_json = json.dumps(segs, ensure_ascii=False)[:120_000]
            user_content = (f"{user_content}\n\nAudio sudah diubah ke teks oleh mesin ASR. Segmen ASR (JSON, detik):\n"
                            f"{asr_json}\n\nPakai timestamp ASR. Perbaiki salah dengar yang jelas, beri label penutur, "
                            "dan isi field lain sesuai skema.")
            attachments = [a for a in attachments or [] if not a.mime_type.startswith("audio/")]
        content: list[dict] = []
        for a in attachments or []:
            if a.file_uri:
                raise LLMProviderError(AUDIO_UNSUPPORTED_MSG, code="ai_unsupported")
            mime, data = a.mime_type, a.data
            if mime == "application/pdf":
                try:
                    mime, data = "image/png", pdf_page_to_png(data)
                except Exception as e:  # noqa: BLE001
                    raise LLMProviderError("Halaman PDF gagal dirender untuk AI.", code="ai_bad_request") from e
            content.append({"type": "image_url",
                            "image_url": {"url": f"data:{mime};base64,{base64.b64encode(data).decode()}",
                                          "detail": "high"}})
        content.append({"type": "text", "text": user_content})
        sys_text = (f"{system}\n\nBalas HANYA dengan satu objek JSON valid (tanpa markdown) yang memenuhi JSON Schema "
                    f"berikut:\n{json.dumps(schema_for(schema), ensure_ascii=False)}")
        messages = [{"role": "system", "content": sys_text}, {"role": "user", "content": content}]
        start = time.perf_counter()
        model = self._model_for_call()
        data = self._request(messages, schema, model)
        last_error: Exception | None = None
        for attempt in range(2):
            text = _extract_text(data)
            try:
                obj = schema.model_validate(json.loads(_strip_fence(text)))
                usage = data.get("usage") or {}
                ran = str(data.get("model") or model)  # model yang benar-benar dijalankan gateway
                log.info("openai_compat model=%s prompt=%s %.1fs in=%s out=%s", ran, prompt_version,
                         time.perf_counter() - start, usage.get("prompt_tokens"), usage.get("completion_tokens"))
                return obj, LLMUsage(int(usage.get("prompt_tokens") or 0), int(usage.get("completion_tokens") or 0), ran)
            except (ValueError, ValidationError) as e:
                last_error = e
                if attempt == 0:
                    messages = messages + [
                        {"role": "assistant", "content": text[:20000]},
                        {"role": "user", "content": f"Output tidak valid terhadap skema: {str(e)[:500]}. "
                                                    "Kirim ulang JSON lengkap yang valid saja."},
                    ]
                    data = self._request(messages, schema, model)
        raise LLMProviderError("AI mengembalikan format yang tidak valid.", retryable=True, code="ai_invalid_output",
                               details={"error": str(last_error)[:500]})


def _strip_fence(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else ""
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    return t.strip()


def _extract_text(data: dict) -> str:
    choices = data.get("choices") or []
    if not choices:
        raise LLMProviderError("AI tidak memberi jawaban.", retryable=True, code="ai_empty")
    c = choices[0]
    if c.get("finish_reason") == "length":
        raise LLMProviderError("Bagian dokumen terlalu panjang untuk satu permintaan AI.", code="ai_too_long")
    msg = c.get("message") or {}
    if msg.get("refusal"):
        raise LLMProviderError("AI menolak memproses bagian ini.", code="ai_blocked")
    content = msg.get("content")
    if isinstance(content, list):  # beberapa gateway mengembalikan parts
        content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
    text = (content or "").strip()
    if not text:
        raise LLMProviderError("AI mengembalikan respons kosong.", retryable=True, code="ai_empty")
    return text
