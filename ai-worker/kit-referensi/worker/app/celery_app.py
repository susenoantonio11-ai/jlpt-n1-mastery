from celery import Celery
from .config import settings

celery_app = Celery(
    "manabi_worker",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.tasks"],
)
celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    task_reject_on_worker_lost=True,
    task_time_limit=settings.job_timeout_seconds,
    task_soft_time_limit=max(60, settings.job_timeout_seconds - 60),
)
