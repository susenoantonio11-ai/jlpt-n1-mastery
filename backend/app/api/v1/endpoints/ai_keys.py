"""Pengaturan API key AI oleh admin. Key disimpan terenkripsi (Fernet) di Postgres, tidak pernah dikembalikan."""
from fastapi import APIRouter, HTTPException, Request

from app.ai.providers import get_provider
from app.api.deps import AdminUser, DbSession
from app.core import secret_box
from app.core.config import get_settings
from app.core.rate_limit import limiter
from app.schemas.ai_keys import AIKeyIn, AIKeysOut, AIKeyStatus, AIKeyVerifyOut, Provider
from app.services import ai_keys

router = APIRouter(prefix="/admin/ai-keys", tags=["admin"])


def _out(db) -> AIKeysOut:
    ai_keys.invalidate()
    prov = get_settings().resolved_ai_provider
    return AIKeysOut(active_provider=prov, active_model=None if prov == "none" else get_provider().model,
                     encryption=secret_box.key_mode(),
                     keys=[AIKeyStatus(**k.__dict__) for k in ai_keys.status(db)])


@router.get("", response_model=AIKeysOut)
def list_keys(_: AdminUser, db: DbSession):
    return _out(db)


@router.put("/{provider}", response_model=AIKeysOut)
@limiter.limit("10/minute")
def set_key(request: Request, provider: Provider, body: AIKeyIn, user: AdminUser, db: DbSession):
    value = body.api_key.get_secret_value()
    try:
        value = ai_keys.validate_format(value)
    except ValueError as e:
        raise HTTPException(422, detail={"code": "invalid_api_key_format", "message": str(e)}) from None
    if body.verify:
        ok, msg = ai_keys.verify(provider, value)
        if not ok:
            raise HTTPException(422, detail={"code": "api_key_rejected", "message": msg})
    ai_keys.save(db, provider, value, user.id)
    db.commit()
    return _out(db)


@router.delete("/{provider}", response_model=AIKeysOut)
def delete_key(provider: Provider, user: AdminUser, db: DbSession):
    ai_keys.delete(db, provider, user.id)
    db.commit()
    return _out(db)


@router.post("/{provider}/verify", response_model=AIKeyVerifyOut)
@limiter.limit("10/minute")
def verify_key(request: Request, provider: Provider, _: AdminUser):
    ok, msg = ai_keys.verify(provider)
    return AIKeyVerifyOut(ok=ok, message=msg)
