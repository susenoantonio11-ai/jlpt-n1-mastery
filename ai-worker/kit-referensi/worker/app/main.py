import secrets
from fastapi import FastAPI, Header, HTTPException
from .config import settings
from .schemas import JobRequest, JobAccepted
from .celery_app import celery_app
from .tasks import process_media

app = FastAPI(title="MANABI AI Worker", version="0.1.0")

def check_token(auth: str | None):
    expected = f"Bearer {settings.worker_api_token}"
    if not auth or not secrets.compare_digest(auth, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")

@app.get("/health")
def health():
    return {"status": "ok", "service": "manabi-ai-worker"}

@app.post("/v1/jobs", response_model=JobAccepted, status_code=202)
def create_job(body: JobRequest, authorization: str | None = Header(default=None)):
    check_token(authorization)
    task = process_media.delay(body.model_dump())
    return JobAccepted(job_id=body.job_id, status="queued", task_id=task.id)
