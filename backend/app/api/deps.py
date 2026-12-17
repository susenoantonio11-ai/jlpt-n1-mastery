import uuid
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.security import decode_access_token
from app.db.session import get_db
from app.models import User
from app.models.enums import UserRole
from app.services.auth_service import get_active_user

ACCESS_COOKIE = "jlpt_access"
REFRESH_COOKIE = "jlpt_refresh"

DbSession = Annotated[Session, Depends(get_db)]


def _extract_token(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return request.cookies.get(ACCESS_COOKIE)


def get_current_user(request: Request, db: DbSession) -> User:
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "unauthorized", "message": "Silakan login"})
    token = _extract_token(request)
    if not token:
        raise unauthorized
    try:
        payload = decode_access_token(token)
        user_id = uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise unauthorized from None
    user = get_active_user(db, user_id)
    if user is None:
        raise unauthorized
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_role(*roles: UserRole):
    def checker(user: CurrentUser) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail={"code": "forbidden", "message": "Akses ditolak"})
        return user
    return checker


def require_admin(user: CurrentUser) -> User:
    """RBAC admin: role dibaca dari baris users (via token tepercaya), bukan dari payload/query browser.
    Dipakai di SEMUA operasi pembuatan konten: import, upload, proses, retry, review, verifikasi, publish."""
    if user.role != UserRole.ADMIN:
        raise HTTPException(status.HTTP_403_FORBIDDEN,
                            detail={"code": "admin_required", "message": "Admin access required"})
    return user


AdminUser = Annotated[User, Depends(require_admin)]
