"""API worker VPS: menerima job dari MANABI. Dijalankan di belakang Caddy (HTTPS) dan hanya bind ke
jaringan internal Docker.

POST /v1/jobs       Authorization: Bearer <WORKER_API_TOKEN>, body JobDispatch -> 202 (transkripsi)
POST /v1/documents  Authorization: Bearer <WORKER_API_TOKEN>, body {job_id, run} -> 202 (OCR dokumen scan)
GET  /health   tanpa detail sensitif
"""
import hmac
import logging
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.schemas.transcription_worker import JobDispatch
from app.worker.remote.settings import get_remote_settings

log = logging.getLogger("manabi.worker.api")
cfg = get_remote_settings()
cfg.assert_ready()

app = FastAPI(title="MANABI AI Worker", version="1.0.0", docs_url=None, redoc_url=None, openapi_url=None)


def _check(authorization: str | None) -> None:
    given = (authorization or "").removeprefix("Bearer ").strip().encode()
    if not given or not hmac.compare_digest(given, cfg.worker_api_token.get_secret_value().encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")


@app.get("/health")
def health():
    from app.worker.remote.tasks import rds
    try:
        rds().ping()
        queue = "ok"
    except Exception:  # noqa: BLE001
        queue = "unavailable"
    return {"status": "ok" if queue == "ok" else "degraded", "queue": queue}


@app.post("/v1/jobs", status_code=status.HTTP_202_ACCEPTED)
def create_job(body: JobDispatch, authorization: Annotated[str | None, Header()] = None):
    _check(authorization)
    from app.worker.remote.tasks import enqueue
    job = body.model_dump(mode="json")
    created = enqueue(job)
    log.info("Job %s percobaan %d %s", job["job_id"], job["attempt"], "masuk antrean" if created else "sudah ada")
    return {"job_id": job["job_id"], "status": "queued" if created else "duplicate"}


class DocumentDispatch(BaseModel):
    job_id: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")
    run: int = Field(ge=1)


@app.post("/v1/documents", status_code=status.HTTP_202_ACCEPTED)
def create_document_job(body: DocumentDispatch, authorization: Annotated[str | None, Header()] = None):
    """Job OCR dokumen scan (lokal, Tesseract). Masuk antrean Celery yang sama dengan transkripsi."""
    _check(authorization)
    from app.worker.remote.tasks import enqueue_document
    created = enqueue_document(body.job_id, body.run)
    log.info("Job OCR %s run %d %s", body.job_id, body.run, "masuk antrean" if created else "sudah ada")
    return {"job_id": body.job_id, "status": "queued" if created else "duplicate"}
