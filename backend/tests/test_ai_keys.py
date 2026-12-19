"""API key AI terenkripsi: diisi admin, disimpan sebagai ciphertext, tidak pernah dikembalikan API."""
import pytest
from sqlalchemy import text

from app.ai.providers import get_provider
from app.core import secret_box
from app.core.config import get_settings
from app.db.session import engine
from app.services import ai_keys
from tests.conftest import register, register_admin

KEY = "AIzaTEST_only_not_a_real_key_1234567890Zq9x"


@pytest.fixture(autouse=True)
def _auto(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "ai_provider", "auto")
    monkeypatch.setattr(s, "gemini_api_key", None)
    monkeypatch.setattr(s, "anthropic_api_key", None)
    monkeypatch.setattr(ai_keys, "verify", lambda provider, value=None, timeout=15.0: (True, "ok"))
    get_provider.cache_clear()
    yield
    get_provider.cache_clear()


def test_roundtrip_and_multifernet(monkeypatch):
    tok = secret_box.encrypt("rahasia")
    assert "rahasia" not in tok and secret_box.decrypt(tok) == "rahasia"
    assert secret_box.key_mode() == "derived"
    # Pasang key khusus: ciphertext lama (key turunan) tetap terbaca, enkripsi baru memakai key khusus
    from cryptography.fernet import Fernet
    from pydantic import SecretStr
    monkeypatch.setattr(get_settings(), "secrets_encryption_key", SecretStr(Fernet.generate_key().decode()))
    secret_box.reset_cache()
    try:
        assert secret_box.key_mode() == "dedicated"
        assert secret_box.decrypt(tok) == "rahasia"
    finally:
        monkeypatch.setattr(get_settings(), "secrets_encryption_key", None)
        secret_box.reset_cache()


def test_admin_sets_key_encrypted_and_ai_mode_activates(client):
    register_admin(client)
    r = client.get("/api/v1/admin/ai-keys")
    assert r.status_code == 200 and r.json()["active_provider"] == "none"
    r = client.put("/api/v1/admin/ai-keys/gemini", json={"api_key": KEY})
    assert r.status_code == 200, r.text
    body = r.text
    assert KEY not in body and KEY[:-4] not in body
    d = r.json()
    g = next(k for k in d["keys"] if k["provider"] == "gemini")
    assert g == {**g, "configured": True, "source": "database", "last4": KEY[-4:], "decrypt_ok": True}
    assert d["active_provider"] == "gemini"
    with engine.begin() as c:
        ct = c.execute(text("SELECT ciphertext FROM app_secrets WHERE name='ai.gemini_api_key'")).scalar_one()
        audit = c.execute(text("SELECT metadata::text FROM audit_logs WHERE action='ai_key.set'")).scalar_one()
    assert KEY not in ct and secret_box.decrypt(ct) == KEY
    assert KEY not in audit
    assert get_provider().name == "gemini"
    assert client.get("/api/v1/ai/status").json()["configured"] is True
    r = client.delete("/api/v1/admin/ai-keys/gemini")
    assert r.json()["active_provider"] == "none"


def test_learner_forbidden_and_bad_format(client):
    register(client)
    assert client.get("/api/v1/admin/ai-keys").status_code == 403
    assert client.put("/api/v1/admin/ai-keys/gemini", json={"api_key": KEY}).status_code == 403


def test_bad_format_does_not_echo(client):
    register_admin(client)
    bad = "short key with spaces"
    r = client.put("/api/v1/admin/ai-keys/anthropic", json={"api_key": bad})
    assert r.status_code == 422 and bad not in r.text


def test_rejected_key_not_saved(client, monkeypatch):
    register_admin(client)
    monkeypatch.setattr(ai_keys, "verify", lambda provider, value=None, timeout=15.0: (False, "ditolak"))
    r = client.put("/api/v1/admin/ai-keys/gemini", json={"api_key": KEY})
    assert r.status_code == 422 and r.json()["error"]["code"] == "api_key_rejected"
    with engine.begin() as c:
        assert c.execute(text("SELECT count(*) FROM app_secrets")).scalar_one() == 0


def test_openai_compat_config_preferred_and_provider(client):
    register_admin(client)
    assert client.put("/api/v1/admin/ai-keys/gemini", json={"api_key": KEY}).status_code == 200
    r = client.put("/api/v1/admin/ai-keys/openai", json={"api_key": "sk-awan_test_only_" + "x" * 30})
    assert r.status_code == 200 and r.json()["active_provider"] == "gemini"  # urutan default
    d = r.json()
    assert d["openai_base_url"] == "https://my.awan.co.id/api/v1" and d["openai_model"] == "sonnet-5"
    assert client.put("/api/v1/admin/ai-keys/openai/config", json={"base_url": "http://x.example/v1"}).status_code == 422
    r = client.put("/api/v1/admin/ai-keys/openai/config",
                   json={"base_url": "https://api.example.com/v1/", "model": "gpt-vision-x"})
    assert r.status_code == 200 and r.json()["openai_base_url"] == "https://api.example.com/v1"
    r = client.put("/api/v1/admin/ai-keys/preferred", json={"provider": "openai"})
    assert r.json()["active_provider"] == "openai" and r.json()["preferred_provider"] == "openai"
    p = get_provider()
    assert (p.name, p.model, p.base_url) == ("openai", "gpt-vision-x", "https://api.example.com/v1")
    r = client.put("/api/v1/admin/ai-keys/preferred", json={"provider": None})
    assert r.json()["active_provider"] == "gemini"


def test_openai_compat_provider_fallbacks_and_pdf_to_image():
    import httpx
    from pydantic import BaseModel

    from app.ai.providers.openai import OpenAICompatProvider

    class Out(BaseModel):
        answer: str

    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        body = __import__("json").loads(req.content)
        seen.append(body)
        assert req.headers["authorization"] == "Bearer k" and req.url.path == "/api/v1/chat/completions"
        if body.get("response_format", {}).get("type") == "json_schema":
            return httpx.Response(400, json={"error": {"message": "response_format not supported"}})
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {
            "content": "```json\n{\"answer\": \"ok\"}\n```"}}], "usage": {"prompt_tokens": 3, "completion_tokens": 2}})

    # PDF satu halaman -> dikirim sebagai PNG
    import pypdfium2 as pdfium
    import io
    doc = pdfium.PdfDocument.new()
    doc.new_page(200, 200)
    buf = io.BytesIO()
    doc.save(buf)
    from app.ai.providers.base import Attachment
    prov = OpenAICompatProvider("k", "sonnet-5", "https://my.awan.co.id/api/v1",
                                client=httpx.Client(transport=httpx.MockTransport(handler)))
    out, usage = prov.generate_structured(system="s", user_content="u", schema=Out, prompt_version="t",
                                          attachments=[Attachment("application/pdf", buf.getvalue())])
    assert out.answer == "ok" and usage.input_tokens == 3
    assert seen[0]["response_format"]["type"] == "json_schema" and seen[1]["response_format"]["type"] == "json_object"
    img = seen[1]["messages"][1]["content"][0]
    assert img["type"] == "image_url" and img["image_url"]["url"].startswith("data:image/png;base64,")


def test_central_metering_and_audio_routing(client, monkeypatch):
    """Semua fitur lewat satu lapisan: pemakaian tercatat tanpa isi, audio diarahkan ke Gemini bila ada key-nya."""
    register_admin(client)
    monkeypatch.setattr(get_settings(), "ai_provider", "mock")
    get_provider.cache_clear()
    from pydantic import BaseModel

    from app.ai.providers import ai_context

    class Out(BaseModel):
        answer: str = "x"

    p = get_provider()
    try:
        with ai_context(purpose="unit_test"):
            p.generate_structured(system="s", user_content="RAHASIA-ISI", schema=Out, prompt_version="t1")
    except Exception:  # mock provider mungkin tidak kenal skema ini: tetap harus tercatat
        pass
    with engine.begin() as c:
        rows = c.execute(text("SELECT metadata::text FROM audit_logs WHERE action='ai.usage'")).scalars().all()
    assert rows and "unit_test" in rows[0] and "RAHASIA-ISI" not in rows[0]
    r = client.get("/api/v1/admin/ai-keys/usage")
    assert r.status_code == 200 and r.json()["rows"][0]["purpose"] == "unit_test"
    # Awan AI aktif + key Gemini ada: teks ke Awan AI, audio ke Gemini
    monkeypatch.setattr(get_settings(), "ai_provider", "auto")
    client.put("/api/v1/admin/ai-keys/gemini", json={"api_key": KEY})
    client.put("/api/v1/admin/ai-keys/openai", json={"api_key": "sk-awan_test_only_" + "x" * 30})
    client.put("/api/v1/admin/ai-keys/preferred", json={"provider": "openai"})
    # Default: transkripsi Media Library memakai Whisper lokal, bukan LLM
    assert client.get("/api/v1/admin/ai-keys").json()["transcribe_provider"] == "whisper"
    assert get_provider().name == "openai" and get_provider("audio").name == "openai"
    opts = client.get("/api/v1/media/transcriptions/options").json()
    assert opts["llm_transcribe"] is False
    r = client.put("/api/v1/admin/ai-keys/transcribe", json={"provider": "gemini"})
    assert r.json()["transcribe_provider"] == "gemini" and get_provider("audio").name == "gemini"
    assert client.get("/api/v1/media/transcriptions/options").json()["llm_transcribe"] is True
    client.delete("/api/v1/admin/ai-keys/gemini")
    assert get_provider("audio").name == "openai"  # pilihan Gemini tanpa key: kembali ke provider aktif


def test_openai_compat_transcribes_audio_with_same_key():
    import json as _json

    import httpx

    from app.ai.providers.base import Attachment
    from app.ai.providers.openai import OpenAICompatProvider
    from app.ai.transcription import Transcript

    calls = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.path)
        assert req.headers["authorization"] == "Bearer k"
        if req.url.path.endswith("/audio/transcriptions"):
            assert b"whisper-x" in req.content and b'name="language"' in req.content
            return httpx.Response(200, json={"text": "a", "segments": [{"start": 0.0, "end": 1.5, "text": "すみません"}]})
        body = _json.loads(req.content)
        assert "すみません" in body["messages"][1]["content"][-1]["text"]
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": _json.dumps({
            "segments": [{"start": 0.0, "end": 1.5, "speaker": "男", "text_ja": "すみません"}],
            "vocabulary": [], "summary_id": "ok"})}}], "usage": {"prompt_tokens": 1, "completion_tokens": 1}})

    prov = OpenAICompatProvider("k", "sonnet-5", "https://my.awan.co.id/api/v1", transcribe_model="whisper-x",
                                client=httpx.Client(transport=httpx.MockTransport(handler)))
    out, _ = prov.generate_structured(system="s", user_content="u", schema=Transcript, prompt_version="t",
                                      attachments=[Attachment("audio/mpeg", b"ID3fake")])
    assert out.segments[0].speaker == "男" and calls[0].endswith("/audio/transcriptions")

    def no_audio(req: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"error": {"message": "not found"}})

    prov2 = OpenAICompatProvider("k", base_url="https://my.awan.co.id/api/v1",
                                 client=httpx.Client(transport=httpx.MockTransport(no_audio)))
    import pytest as _pytest

    from app.ai.providers.base import LLMProviderError
    with _pytest.raises(LLMProviderError) as e:
        prov2.generate_structured(system="s", user_content="u", schema=Transcript, prompt_version="t",
                                  attachments=[Attachment("audio/mpeg", b"x")])
    assert e.value.code == "ai_unsupported" and "Whisper lokal" in e.value.message


def test_model_selection_global_and_per_feature(client, monkeypatch):
    """Model pilihan admin dipakai di request ke gateway, dan override per fitur menang untuk fiturnya."""
    import json as _json

    import httpx

    from app.ai.providers import ai_context
    from app.ai.providers.openai import OpenAICompatProvider

    register_admin(client)
    client.put("/api/v1/admin/ai-keys/openai", json={"api_key": "sk-awan_test_only_" + "x" * 30})
    r = client.put("/api/v1/admin/ai-keys/openai/config", json={
        "base_url": "https://my.awan.co.id/api/v1", "model": "gemini-38",
        "model_overrides": {"tutor": "opus-5", "nope": "x"}})
    assert r.status_code == 422  # grup tidak dikenal ditolak
    r = client.put("/api/v1/admin/ai-keys/openai/config", json={
        "base_url": "https://my.awan.co.id/api/v1", "model": "gemini-38", "model_overrides": {"tutor": "opus-5"}})
    d = r.json()
    assert d["openai_model"] == "gemini-38" and d["openai_model_overrides"] == {"tutor": "opus-5"}
    assert "extract" in d["model_groups"]
    sent = []

    def handler(req):
        body = _json.loads(req.content)
        sent.append(body["model"])
        return httpx.Response(200, json={"model": body["model"] + "-20261201", "choices": [{"finish_reason": "stop",
                              "message": {"content": "{\"answer\": \"ok\"}"}}], "usage": {}})

    from pydantic import BaseModel

    class Out(BaseModel):
        answer: str

    p = OpenAICompatProvider("k", get_provider().model, "https://my.awan.co.id/api/v1",
                             client=httpx.Client(transport=httpx.MockTransport(handler)))
    _, u1 = p.generate_structured(system="s", user_content="u", schema=Out, prompt_version="t")
    with ai_context(purpose="tutor"):
        _, u2 = p.generate_structured(system="s", user_content="u", schema=Out, prompt_version="t")
    assert sent == ["gemini-38", "opus-5"] and u2.model == "opus-5-20261201"  # model yang dijalankan gateway dicatat
