from sqlalchemy import select

from app.models import AuditLog, RefreshToken, User
from tests.conftest import register


def test_register_sets_httponly_cookies_and_hashes_password(client, db):
    r = register(client)
    assert r.status_code == 201
    assert r.json()["email"] == "user@example.com"
    cookies = r.headers.get_list("set-cookie")
    assert any(c.startswith("jlpt_access=") and "HttpOnly" in c for c in cookies)
    assert any(c.startswith("jlpt_refresh=") and "Path=/api/v1/auth" in c for c in cookies)
    user = db.scalar(select(User))
    assert user.password_hash.startswith("$argon2id$")
    assert user.settings is not None and user.settings.daily_question_target == 20


def test_register_duplicate_email_case_insensitive(client):
    assert register(client).status_code == 201
    r = register(client, email="USER@example.com")
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "email_taken"


def test_register_weak_password_rejected(client):
    r = register(client, password="onlyletters")
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def test_login_wrong_password_and_unknown_email_same_error(client):
    register(client)
    client.cookies.clear()
    a = client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "WrongPass123"})
    b = client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": "WrongPass123"})
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json()


def test_protected_route_requires_auth(client):
    assert client.get("/api/v1/dashboard/summary").status_code == 401
    assert client.get("/api/v1/users/me").status_code == 401


def test_login_then_me(client):
    register(client)
    client.cookies.clear()
    r = client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "Password123"})
    assert r.status_code == 200
    me = client.get("/api/v1/users/me")
    assert me.status_code == 200 and me.json()["display_name"] == "Tester"


def test_bearer_token_rejects_garbage(client):
    r = client.get("/api/v1/users/me", headers={"Authorization": "Bearer abc.def.ghi"})
    assert r.status_code == 401


def test_refresh_rotation_and_reuse_detection(client, db):
    register(client)
    old_refresh = client.cookies.get("jlpt_refresh")
    r = client.post("/api/v1/auth/refresh")
    assert r.status_code == 200
    new_refresh = client.cookies.get("jlpt_refresh")
    assert new_refresh and new_refresh != old_refresh
    # Pakai ulang token lama -> ditolak dan semua sesi dicabut
    client.cookies.clear()
    client.cookies.set("jlpt_refresh", old_refresh, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh").status_code == 401
    db.expire_all()
    assert all(t.revoked_at is not None for t in db.scalars(select(RefreshToken)))
    assert db.scalar(select(AuditLog).where(AuditLog.action == "auth.refresh_reuse_detected")) is not None


def test_logout_revokes_refresh(client, db):
    register(client)
    assert client.post("/api/v1/auth/logout").status_code == 204
    db.expire_all()
    assert db.scalar(select(RefreshToken)).revoked_at is not None


def test_foreign_origin_blocked(client):
    r = client.post("/api/v1/auth/login", json={"email": "a@example.com", "password": "x"},
                    headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_update_settings_validation(client):
    register(client)
    ok = client.patch("/api/v1/users/me/settings", json={"daily_question_target": 30, "theme": "dark"})
    assert ok.status_code == 200 and ok.json()["daily_question_target"] == 30
    bad = client.patch("/api/v1/users/me/settings", json={"timezone": "Mars/Base"})
    assert bad.status_code == 422
    bad2 = client.patch("/api/v1/users/me/settings", json={"daily_question_target": 0})
    assert bad2.status_code == 422


def _set_cookie_headers(r) -> dict[str, str]:
    return {h.split("=", 1)[0]: h for h in r.headers.get_list("set-cookie")}


def test_login_remember_false_sets_session_cookies(client):
    register(client)
    client.cookies.clear()
    r = client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "Password123", "remember": False})
    assert r.status_code == 200
    h = _set_cookie_headers(r)
    # Refresh + hint tanpa Max-Age (cookie sesi), access tetap pendek
    assert "max-age" not in h["jlpt_refresh"].lower()
    assert "max-age" not in h["jlpt_session"].lower() and "jlpt_session=s" in h["jlpt_session"]
    assert "max-age" in h["jlpt_access"].lower()
    # Rotasi refresh mempertahankan pilihan "tidak diingat"
    r2 = client.post("/api/v1/auth/refresh")
    assert r2.status_code == 200
    assert "max-age" not in _set_cookie_headers(r2)["jlpt_refresh"].lower()


def test_login_remember_default_is_persistent(client):
    register(client)
    client.cookies.clear()
    r = client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "Password123"})
    h = _set_cookie_headers(r)
    assert "max-age" in h["jlpt_refresh"].lower() and "jlpt_session=1" in h["jlpt_session"]
