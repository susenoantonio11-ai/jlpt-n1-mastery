import logging, shutil, tempfile, traceback
from pathlib import Path
from .celery_app import celery_app
from .config import settings
from .media import download_media, probe_duration, extract_audio
from .transcription import transcribe
from .topic_segmentation import segment_topics
from .callback import send_callback

log = logging.getLogger(__name__)

@celery_app.task(bind=True, name="app.tasks.process_media", max_retries=2)
def process_media(self, job: dict):
    job_id = job["job_id"]
    root = Path(settings.temp_dir)
    root.mkdir(parents=True, exist_ok=True)
    job_dir = Path(tempfile.mkdtemp(prefix=f"job-{self.request.id}-", dir=root))
    try:
        source = download_media(job["media_url"], job_dir)
        duration = probe_duration(source)
        audio = job_dir / "audio-16k-mono.wav"
        extract_audio(source, audio)
        result = transcribe(str(audio), job.get("requested_language", "auto"))
        topics = segment_topics(result["segments"]) if settings.enable_topic_segmentation else []
        payload = {
            "job_id": job_id,
            "media_id": job["media_id"],
            "status": "completed",
            "language": result["language"],
            "language_probability": result["language_probability"],
            "duration_seconds": duration,
            "segments": result["segments"],
            "topics": topics,
            "worker": {
                "model": settings.whisper_model,
                "compute_type": settings.whisper_compute_type,
                "task_id": self.request.id,
            },
        }
        send_callback(payload)
        return {"job_id": job_id, "status": "completed"}
    except Exception as exc:
        log.exception("Job failed: %s", job_id)
        try:
            send_callback({
                "job_id": job_id,
                "media_id": job.get("media_id"),
                "status": "failed",
                "error": {"code": "PROCESSING_FAILED", "message": str(exc)[:500]},
            })
        except Exception:
            log.exception("Failure callback also failed for job %s", job_id)
        raise
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)
