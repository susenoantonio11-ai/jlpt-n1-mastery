"""Pencatatan pemakaian AI terpusat: SETIAP panggilan model (fitur learner, Content Studio, Sensei, analisis ujian)
lewat MeteredProvider, sehingga jumlah panggilan dan token tercatat di audit_logs (action ai.usage).

Yang dicatat hanya metadata: fitur (purpose), provider, model, token, durasi, status. Tidak pernah key, prompt,
isi dokumen, atau jawaban model. Pencatatan memakai sesi DB terpisah dan best-effort: gagal mencatat tidak boleh
menggagalkan fitur.
"""
import contextvars
import logging
import time
from contextlib import contextmanager

log = logging.getLogger("app.ai.metering")
USAGE_ACTION = "ai.usage"
_ctx: contextvars.ContextVar[dict] = contextvars.ContextVar("ai_ctx", default={})


@contextmanager
def ai_context(*, user_id=None, purpose: str | None = None):
    """Tandai panggilan AI di dalam blok ini dengan user dan nama fitur (untuk laporan pemakaian)."""
    token = _ctx.set({**_ctx.get(), **{k: v for k, v in {"user_id": user_id, "purpose": purpose}.items() if v}})
    try:
        yield
    finally:
        _ctx.reset(token)


def _record(meta: dict) -> None:
    try:
        from app.db.session import SessionLocal
        from app.models import AuditLog
        with SessionLocal() as db:
            db.add(AuditLog(user_id=None, action=USAGE_ACTION, entity_type="ai", meta=meta))
            db.commit()
    except Exception as e:  # noqa: BLE001
        log.warning("gagal mencatat pemakaian AI: %s", type(e).__name__)


class MeteredProvider:
    """Pembungkus tipis provider: meneruskan semua atribut, mencatat setiap generate_structured."""

    def __init__(self, inner):
        self._inner = inner

    def __getattr__(self, item):
        return getattr(self._inner, item)

    def generate_structured(self, *, prompt_version: str, **kw):
        ctx = _ctx.get()
        start = time.perf_counter()
        meta = {"purpose": ctx.get("purpose") or prompt_version, "prompt_version": prompt_version,
                "provider": self._inner.name, "model": self._inner.model,
                "user": str(ctx["user_id"]) if ctx.get("user_id") else None}
        try:
            result, usage = self._inner.generate_structured(prompt_version=prompt_version, **kw)
        except Exception as e:
            code = getattr(e, "code", type(e).__name__)
            if code != "ai_not_configured":
                _record({**meta, "ok": False, "error": str(code)[:40], "ms": int((time.perf_counter() - start) * 1000)})
            raise
        _record({**meta, "ok": True, "model": usage.model, "in": usage.input_tokens, "out": usage.output_tokens,
                 "ms": int((time.perf_counter() - start) * 1000)})
        return result, usage
