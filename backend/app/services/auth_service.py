import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import (
    create_access_token, hash_password, hash_refresh_token, new_refresh_token, verify_password,
)
from app.models import RefreshToken, User, UserSettings
from app.services import audit

# Hash dummy untuk menyamakan waktu respons saat email tidak ditemukan (mitigasi user enumeration)
_DUMMY_HASH = hash_password("dummy-password-for-timing-1")


class AuthError(Exception):
    def __init__(self, code: str, message: str):
        self.code, self.message = code, message
        super().__init__(message)


def get_user_by_email(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(func.lower(User.email) == email.lower()))


def register_user(db: Session, email: str, password: str, display_name: str, ip: str | None = None) -> User:
    if get_user_by_email(db, email):
        raise AuthError("email_taken", "Email sudah terdaftar")
    user = User(email=email.lower(), password_hash=hash_password(password), display_name=display_name)
    user.settings = UserSettings()
    db.add(user)
    db.flush()
    audit.record(db, "auth.register", user.id, "user", str(user.id), ip=ip)
    db.commit()
    db.refresh(user)
    return user


def authenticate(db: Session, email: str, password: str, ip: str | None = None) -> User:
    user = get_user_by_email(db, email)
    if user is None:
        verify_password(password, _DUMMY_HASH)
        raise AuthError("invalid_credentials", "Email atau password salah")
    if not verify_password(password, user.password_hash):
        audit.record(db, "auth.login_failed", user.id, ip=ip)
        db.commit()
        raise AuthError("invalid_credentials", "Email atau password salah")
    if not user.is_active:
        raise AuthError("inactive", "Akun dinonaktifkan")
    user.last_login_at = datetime.now(UTC)
    audit.record(db, "auth.login", user.id, ip=ip)
    db.commit()
    return user


def issue_tokens(db: Session, user: User, user_agent: str | None = None) -> tuple[str, str]:
    s = get_settings()
    plain, hashed = new_refresh_token()
    db.add(RefreshToken(user_id=user.id, token_hash=hashed, user_agent=(user_agent or "")[:255],
                        expires_at=datetime.now(UTC) + timedelta(days=s.refresh_token_ttl_days)))
    db.commit()
    return create_access_token(user.id, user.role.value), plain


def rotate_refresh_token(db: Session, token: str, user_agent: str | None = None) -> tuple[User, str, str]:
    """Rotasi refresh token. Pemakaian ulang token yang sudah dirotasi dianggap pencurian:
    semua sesi user dicabut."""
    now = datetime.now(UTC)
    rt = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(token)).with_for_update())
    if rt is None:
        raise AuthError("invalid_refresh", "Sesi tidak valid")
    if rt.revoked_at is not None:
        db.execute(update(RefreshToken).where(RefreshToken.user_id == rt.user_id, RefreshToken.revoked_at.is_(None))
                   .values(revoked_at=now))
        audit.record(db, "auth.refresh_reuse_detected", rt.user_id)
        db.commit()
        raise AuthError("invalid_refresh", "Sesi tidak valid")
    if rt.expires_at <= now:
        raise AuthError("expired_refresh", "Sesi telah berakhir")
    user = db.get(User, rt.user_id)
    if user is None or not user.is_active:
        raise AuthError("invalid_refresh", "Sesi tidak valid")
    access, plain = issue_tokens(db, user, user_agent)
    new_rt = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(plain)))
    rt.revoked_at = now
    rt.replaced_by_id = new_rt.id if new_rt else None
    db.commit()
    return user, access, plain


def revoke_refresh_token(db: Session, token: str | None) -> None:
    if not token:
        return
    rt = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(token)))
    if rt and rt.revoked_at is None:
        rt.revoked_at = datetime.now(UTC)
        audit.record(db, "auth.logout", rt.user_id)
        db.commit()


def get_active_user(db: Session, user_id: uuid.UUID) -> User | None:
    user = db.get(User, user_id)
    return user if user and user.is_active else None
