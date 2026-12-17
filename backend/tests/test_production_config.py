"""Konfigurasi production dan middleware proteksi proxy."""
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings

GOOD = dict(
    environment="production", cookie_secure=True, jwt_secret_key="x" * 40, proxy_shared_secret="p" * 40,
    cors_origins="https://jlpt.example.com", database_url="postgresql://u:strong@db.example.com/jlpt?sslmode=require",
    storage_backend="s3", s3_endpoint_url="http://minio:9000", s3_public_endpoint_url="https://files.example.com",
    s3_bucket="manabi-files", s3_access_key_id="manabi", s3_secret_access_key="s" * 40,
)


def test_db_url_normalized_for_psycopg():
    s = Settings(**GOOD)
    assert s.database_url.startswith("postgresql+psycopg://")
    assert Settings(database_url="postgres://u:p@h/d").database_url == "postgresql+psycopg://u:p@h/d"


def test_cors_origins_accept_comma_and_json():
    assert Settings(cors_origins="https://a.com/, https://b.com").cors_origins == ["https://a.com", "https://b.com"]
    assert Settings(cors_origins='["https://a.com"]').cors_origins == ["https://a.com"]


def test_production_safe_config_passes():
    s = Settings(**GOOD)
    s.assert_production_safe()
    assert s.api_docs_enabled is False


@pytest.mark.parametrize("override", [
    {"proxy_shared_secret": None},
    {"proxy_shared_secret": "short"},
    {"cors_origins": "http://localhost:3000"},
    {"cookie_secure": False},
    {"jwt_secret_key": "dev-only-change-me-please-32bytes-min"},
    {"database_url": "postgresql://jlpt:jlpt_dev_password@db/jlpt"},
    {"storage_backend": "local"},
    {"storage_backend": "auto", "s3_bucket": None},
    {"s3_secret_access_key": None},
    {"s3_public_endpoint_url": "http://files.example.com"},
])
def test_production_rejects_unsafe_config(override):
    with pytest.raises(RuntimeError):
        Settings(**{**GOOD, **override}).assert_production_safe()


def test_proxy_secret_gate(monkeypatch):
    import app.main as main
    monkeypatch.setattr(main, "_proxy_secret", b"s" * 40)
    with TestClient(main.app) as c:
        assert c.get("/api/v1/health").status_code == 200  # health dikecualikan
        r = c.get("/api/v1/auth/session")
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
        assert c.get("/api/v1/auth/session", headers={"x-proxy-secret": "salah"}).status_code == 403
        assert c.get("/api/v1/auth/session", headers={"x-proxy-secret": "s" * 40}).status_code == 401


def test_large_body_rejected(client):
    r = client.post("/api/v1/auth/login", content=b"x" * (600 * 1024), headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_request_id_sanitized(client):
    r = client.get("/api/v1/health", headers={"x-request-id": "abc\r\nFAKE LOG"})
    assert r.headers["x-request-id"] == "abcFAKELOG"


def test_client_ip_from_trusted_proxy_header(monkeypatch):
    from starlette.requests import Request

    from app.core import rate_limit
    from app.core.config import get_settings

    def req(headers):
        return Request({"type": "http", "headers": [(k.encode(), v.encode()) for k, v in headers.items()],
                        "client": ("10.0.0.5", 1234)})

    monkeypatch.setattr(get_settings(), "proxy_shared_secret", None)
    assert rate_limit.client_ip(req({"x-client-ip": "1.2.3.4"})) == "10.0.0.5"  # tanpa secret tidak dipercaya
    from pydantic import SecretStr
    monkeypatch.setattr(get_settings(), "proxy_shared_secret", SecretStr("s" * 40))
    assert rate_limit.client_ip(req({"x-client-ip": "1.2.3.4"})) == "1.2.3.4"
    assert rate_limit.client_ip(req({"x-client-ip": "bukan-ip"})) == "10.0.0.5"
