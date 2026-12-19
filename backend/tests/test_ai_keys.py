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
