"""Pengaturan API key AI oleh admin. Key disimpan terenkripsi (Fernet) di Postgres, tidak pernah dikembalikan."""
from fastapi import APIRouter, HTTPException, Request

from app.ai.providers import get_provider
from app.api.deps import AdminUser, DbSession
from app.core import secret_box
from app.core.config import get_settings
from app.core.rate_limit import limiter
from app.schemas.ai_keys import AIKeyIn, AIKeysOut, AIKeyStatus, AIKeyVerifyOut, AIUsageOut, AIUsageRow, ModelListOut, OpenAIConfigIn, PreferredIn, Provider, TranscribeIn
from app.services import ai_keys

router = APIRouter(prefix="/admin/ai-keys", tags=["admin"])


def _out(db) -> AIKeysOut:
    ai_keys.invalidate()
    prov = get_settings().resolved_ai_provider
    cfg = ai_keys.openai_config()
    return AIKeysOut(active_provider=prov, active_model=None if prov == "none" else get_provider().model,
                     encryption=secret_box.key_mode(), preferred_provider=ai_keys.preferred_provider(),
                     provider_locked=get_settings().ai_provider != "auto",
                     openai_base_url=cfg["base_url"], openai_model=cfg["model"],
                     openai_transcribe_model=cfg["transcribe_model"], transcribe_provider=ai_keys.transcribe_provider(),
                     openai_model_overrides=ai_keys.model_overrides(), model_groups=ai_keys.MODEL_GROUPS,
                     keys=[AIKeyStatus(**k.__dict__) for k in ai_keys.status(db)])


@router.get("", response_model=AIKeysOut)
def list_keys(_: AdminUser, db: DbSession):
    return _out(db)


@router.get("/usage", response_model=AIUsageOut)
def usage(_: AdminUser, db: DbSession, days: int = 30):
    """Ringkasan pemakaian AI per fitur dan model (dari pencatatan terpusat, tanpa isi prompt)."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import Integer, cast, func, select

    from app.ai.metering import USAGE_ACTION
    from app.models import AuditLog
    days = max(1, min(days, 365))
    m = AuditLog.meta
    purpose, prov, model = m["purpose"].astext, m["provider"].astext, m["model"].astext
    ok = m["ok"].astext == "true"
    q = (select(purpose, prov, model, func.count(), func.count().filter(~ok),
                func.coalesce(func.sum(cast(m["in"].astext, Integer)), 0),
                func.coalesce(func.sum(cast(m["out"].astext, Integer)), 0))
         .where(AuditLog.action == USAGE_ACTION, AuditLog.created_at >= datetime.now(UTC) - timedelta(days=days))
         .group_by(purpose, prov, model).order_by(func.count().desc()))
    rows = [AIUsageRow(purpose=p or "-", provider=pv or "-", model=md or "-", calls=c, errors=e, input_tokens=i,
                       output_tokens=o) for p, pv, md, c, e, i, o in db.execute(q).all()]
    return AIUsageOut(days=days, rows=rows)


@router.put("/transcribe", response_model=AIKeysOut)
def set_transcribe(body: TranscribeIn, user: AdminUser, db: DbSession):
    ai_keys.set_transcribe_provider(db, body.provider, user.id)
    db.commit()
    return _out(db)


@router.put("/preferred", response_model=AIKeysOut)
def set_preferred(body: PreferredIn, user: AdminUser, db: DbSession):
    ai_keys.set_preferred(db, body.provider, user.id)
    db.commit()
    return _out(db)


@router.get("/openai/models", response_model=ModelListOut)
def openai_models(_: AdminUser, refresh: bool = False):
    """Model yang tersedia di gateway (mis. Awan AI), diambil langsung dari endpoint /models dengan key tersimpan."""
    ok, models, msg = ai_keys.list_openai_models(force=refresh)
    return ModelListOut(ok=ok, models=models, message=msg)


@router.put("/openai/config", response_model=AIKeysOut)
def set_openai_config(body: OpenAIConfigIn, user: AdminUser, db: DbSession):
    import re
    try:
        base = ai_keys.validate_base_url(body.base_url) if body.base_url and body.base_url.strip() else None
    except ValueError as e:
        raise HTTPException(422, detail={"code": "invalid_base_url", "message": str(e)}) from None
    model = (body.model or "").strip() or None
    tmodel = (body.transcribe_model or "").strip() or None
    for m in (model, tmodel):
        if m and not re.fullmatch(r"[A-Za-z0-9._:/@-]{1,120}", m):
            raise HTTPException(422, detail={"code": "invalid_model", "message": "Nama model tidak valid."})
    ok_models = r"[A-Za-z0-9._:/@-]{1,120}"
    if body.model_overrides is not None:
        bad = [v for v in body.model_overrides.values() if v and not re.fullmatch(ok_models, v.strip())]
        if bad or any(k not in ai_keys.MODEL_GROUPS for k in body.model_overrides):
            raise HTTPException(422, detail={"code": "invalid_model", "message": "Model per fitur tidak valid."})
        ai_keys.set_model_overrides(db, body.model_overrides, user.id)
    ai_keys.set_openai_config(db, base, model, user.id, tmodel)
    db.commit()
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
