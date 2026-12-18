"""Antrean Celery + Redis di VPS. Satu proses worker (`--pool=solo`), satu job sekaligus.

Alur satu job: lapor mulai -> unduh lewat MANABI -> pipeline (FFmpeg, VAD, faster-whisper, topik) ->
kirim hasil -> hapus file sementara -> minta job tertunda berikutnya.

Catatan desain:
- `task_acks_late=False`: task di-ack saat diambil. Bila worker mati di tengah job, MANABI yang
  memulihkannya (job tanpa progress 15 menit diantrekan ulang, dan job yatim dikirim ulang saat worker
  menyala lewat /pending). Ini menghindari masalah visibility timeout Redis (default 1 jam) yang bisa
  membuat job panjang diproses dua kali.
- Deduplikasi per (job_id, run) dengan kunci Redis SET NX, sehingga kiriman ganda dari MANABI tidak
  membuat task kedua.
"""
import logging
import shutil
import tempfile
import time
import traceback
from pathlib import Path

import httpx
import redis
from celery import Celery
from celery.exceptions import SoftTimeLimitExceeded
from celery.signals import worker_ready, worker_shutting_down

from app.worker import audio as au
from app.worker.core import (
    JobSpec,
    ModelPool,
    PermanentError,
    ResourceMonitor,
    final_metrics,
    run_pipeline,
    sweep_tmp,
)
from app.worker.pipeline import Cancelled, Progress
from app.worker.remote.client import (
    CallbackError,
    DownloadError,
    ManabiClient,
    StaleJob,
)
from app.worker.remote.settings import get_remote_settings

log = logging.getLogger("manabi.worker.tasks")
# httpx mencatat setiap URL pada level INFO, termasuk URL Blob bertanda tangan. Jangan sampai masuk log.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
cfg = get_remote_settings()

celery_app = Celery("manabi_ai_worker", broker=cfg.redis_url)
celery_app.conf.update(
    task_serializer="json", accept_content=["json"], task_ignore_result=True, timezone="UTC", enable_utc=True,
    task_default_queue="transcription", task_acks_late=False, worker_prefetch_multiplier=1,
    task_time_limit=cfg.job_timeout_seconds, task_soft_time_limit=max(60, cfg.job_timeout_seconds - 120),
    broker_transport_options={"visibility_timeout": cfg.job_timeout_seconds + 600},
    broker_connection_retry_on_startup=True, worker_hijack_root_logger=False,
)

DEDUPE_TTL = 3 * 24 * 3600
RUNNING_KEY = "manabi:running"
_redis: redis.Redis | None = None
_models: ModelPool | None = None
_client: ManabiClient | None = None
_stopping = False


def rds() -> redis.Redis:
    global _redis
    if _redis is None:
        _redis = redis.Redis.from_url(cfg.redis_url)
    return _redis


def client() -> ManabiClient:
    global _client
    if _client is None:
        _client = ManabiClient(cfg)
    return _client


def models() -> ModelPool:
    global _models
    if _models is None:
        _models = ModelPool(cfg)
    return _models


def enqueue(job: dict) -> bool:
    """Masukkan job ke antrean bila (job_id, run) belum pernah diterima. True = job baru."""
    key = f"manabi:job:{job['job_id']}:{job.get('run') or job['attempt']}"
    if not rds().set(key, "1", nx=True, ex=DEDUPE_TTL):
        return False
    process_job.apply_async(args=[job])
    return True


@worker_ready.connect
def _on_ready(**_):
    sweep_tmp(cfg)
    rds().delete(RUNNING_KEY)  # proses baru: tidak ada job yang sedang berjalan
    pull_pending.apply_async()


@worker_shutting_down.connect
def _on_shutdown(**_):
    global _stopping
    _stopping = True


@celery_app.task(name="manabi.pull_pending", ignore_result=True)
def pull_pending():
    """Minta MANABI job yang tertunda (worker baru menyala atau baru selesai satu job)."""
    try:
        running = [x.decode() for x in rds().smembers(RUNNING_KEY)]
        jobs, wait = client().pending(running)
    except (CallbackError, httpx.HTTPError) as e:
        log.warning("Gagal mengambil job tertunda: %s", e)
        pull_pending.apply_async(countdown=300)
        return
    n = sum(enqueue(j) for j in jobs)
    if n:
        log.info("%d job tertunda masuk antrean", n)
    if wait:
        # job yang sedang menunggu backoff retry: cek lagi sekali saat waktunya tiba (satu jadwal saja)
        delay = min(max(int(wait), 30), 3600)
        if rds().set("manabi:pull_scheduled", "1", nx=True, ex=max(delay - 5, 1)):
            pull_pending.apply_async(countdown=delay)
    elif not n and cfg.idle_poll_seconds > 0:
        # Jaring pengaman bila kiriman job dari MANABI gagal: cek ulang berkala saat antrean kosong.
        # Kunci Redis memastikan hanya ada satu jadwal cek, tidak menumpuk.
        delay = cfg.idle_poll_seconds
        if rds().set("manabi:pull_scheduled", "1", nx=True, ex=max(delay - 5, 1)):
            pull_pending.apply_async(countdown=delay)


@celery_app.task(name="manabi.process_job", ignore_result=True)
def process_job(job: dict):
    job_id, attempt = job["job_id"], int(job["attempt"])
    spec = JobSpec(job.get("language", "auto"), job.get("model", "small"), bool(job.get("enable_topics", True)))
    if spec.model not in cfg.models:
        log.warning("Job %s meminta model %s yang tidak dilayani worker ini", job_id, spec.model)
        _safe_failed(job_id, attempt, "PROCESSING_FAILED", False, {})
        return
    api = client()
    state = {"cancel": False}

    def report(status: str, pct: int, msg: str) -> None:
        try:
            state["cancel"] = api.progress(job_id, attempt, status, pct, msg) or state["cancel"]
        except (CallbackError, httpx.HTTPError) as e:
            # progress tidak wajib sampai: job tetap jalan, hasil akhir punya retry sendiri
            log.warning("Progress job %s tidak terkirim: %s", job_id, e)

    progress = Progress(report=report, is_cancelled=lambda: state["cancel"] or _stopping,
                        min_interval=cfg.progress_interval_seconds)
    Path(cfg.tmp_dir).mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=f"job-{job_id}-", dir=cfg.tmp_dir))
    timings: dict[str, float] = {}
    mon = ResourceMonitor()
    rds().sadd(RUNNING_KEY, job_id)
    try:
        with mon:
            t0 = time.monotonic()
            try:
                progress("extracting", 1, "Job diambil worker", force=True)
                progress.check()
                progress("extracting", 2, "Mengunduh file sumber", force=True)
                src = api.download(job_id, work / "source.bin")
                timings["download_s"] = round(time.monotonic() - t0, 1)
                progress.check()
                segments, topics, meta = run_pipeline(cfg, models(), src, work, spec, progress, timings, t0)
                progress("segmenting", 97, "Mengirim hasil ke MANABI", force=True)
                metrics = final_metrics(timings, mon, t0, meta["duration"])
                api.result(job_id, attempt, segments, topics, meta, metrics)
                log.info("Job %s selesai: %d segmen, %d topik, %.0f dtk", job_id, len(segments), len(topics),
                         metrics["total_s"])
            except StaleJob:
                log.info("Job %s percobaan %d sudah tidak berlaku, dihentikan", job_id, attempt)
            except Cancelled:
                code = "WORKER_SHUTDOWN" if _stopping and not state["cancel"] else "CANCELLED"
                _safe_failed(job_id, attempt, code, False, {**timings, **mon.summary()})
                log.info("Job %s berhenti (%s)", job_id, code)
            except PermanentError as e:
                _safe_failed(job_id, attempt, e.code, False, {**timings, **mon.summary()})
                log.warning("Job %s gagal permanen: %s", job_id, e)
            except DownloadError as e:
                _safe_failed(job_id, attempt, e.code, e.retryable, {**timings, **mon.summary()})
                log.warning("Job %s gagal unduh: %s", job_id, e)
            except httpx.HTTPError as e:
                _safe_failed(job_id, attempt, "DOWNLOAD_FAILED", True, {**timings, **mon.summary()})
                log.warning("Job %s koneksi gagal: %s", job_id, type(e).__name__)
            except au.AudioError as e:
                _safe_failed(job_id, attempt, "MEDIA_INVALID", False, {**timings, **mon.summary()})
                log.warning("Job %s file tidak valid: %s", job_id, e)
            except SoftTimeLimitExceeded:
                _safe_failed(job_id, attempt, "TIMEOUT", False, {**timings, **mon.summary()})
                log.warning("Job %s melebihi batas waktu", job_id)
            except CallbackError as e:
                # hasil tidak bisa dikirim: MANABI akan memulihkan job lewat aturan heartbeat
                log.error("Job %s: %s", job_id, e)
            except Exception as e:  # noqa: BLE001
                log.error("Job %s error tak terduga:\n%s", job_id, traceback.format_exc())
                _safe_failed(job_id, attempt, "PROCESSING_FAILED", True,
                             {**timings, **mon.summary(), "error_type": type(e).__name__})
    finally:
        shutil.rmtree(work, ignore_errors=True)
        rds().srem(RUNNING_KEY, job_id)
    if not _stopping:
        pull_pending.apply_async()


# ------------------------------------------------------------------ OCR dokumen scan (lokal, tanpa API eksternal)

def enqueue_document(job_id: str, run: int) -> bool:
    """Masukkan job OCR dokumen ke antrean bila (job_id, run) belum pernah diterima. True = job baru.
    Memakai antrean `transcription` yang sudah dikonsumsi worker (satu worker, tanpa layanan baru)."""
    key = f"manabi:doc:{job_id}:{run}"
    if not rds().set(key, "1", nx=True, ex=DEDUPE_TTL):
        return False
    ocr_document.apply_async(args=[{"job_id": job_id, "run": run}])
    return True


@celery_app.task(name="manabi.ocr_document", ignore_result=True,
                 time_limit=cfg.ocr_job_timeout_seconds, soft_time_limit=max(60, cfg.ocr_job_timeout_seconds - 60))
def ocr_document(job: dict):
    """OCR halaman scan satu dokumen: unduh dari object storage VPS (URL bertanda tangan dari MANABI), render
    per halaman (pdfium 300 DPI), Tesseract jpn per halaman, kirim teks + confidence + engine per halaman."""
    from app.services import local_ocr as lo
    job_id, run = job["job_id"], int(job["run"])
    api = client()
    work = Path(tempfile.mkdtemp(prefix=f"doc-{job_id}-", dir=cfg.tmp_dir)) if Path(cfg.tmp_dir).exists() \
        else Path(tempfile.mkdtemp(prefix=f"doc-{job_id}-"))
    t0 = time.monotonic()
    try:
        st = lo.detect(cfg.ocr_tesseract_cmd, cfg.ocr_languages)
        try:
            info = api.doc_start(job_id, run)
        except StaleJob:
            log.info("Job OCR %s run %d sudah tidak berlaku", job_id, run)
            return
        if not st.available:
            api.doc_failed(job_id, run, st.message or "OCR lokal tidak tersedia di AI Worker", True)
            log.error("Job OCR %s: %s", job_id, st.message)
            return
        pages = info.get("pages") or []
        if len(pages) > cfg.ocr_max_pages:
            api.doc_failed(job_id, run, f"Dokumen melebihi batas {cfg.ocr_max_pages} halaman scan per job", False)
            return
        src = api.download_url(info["url"], work / "source.bin")
        data = src.read_bytes()
        mime = info.get("mime_type") or "application/pdf"
        n = lo.page_count(data, mime)
        routes = _routes(data, mime)
        log.info("Job OCR %s: %d halaman scan dari %d, engine %s", job_id, len(pages), n,
                 cfg.ocr_engine if cfg.ocr_engine != "tesseract" else st.engine)
        for p in pages:
            if _stopping:
                log.info("Job OCR %s berhenti karena worker dimatikan, dilanjutkan MANABI nanti", job_id)
                return
            page_no = int(p["page"])
            route = p.get("route") or routes.get(page_no)
            try:
                hybrid = _hybrid_page(data, mime, page_no, route)
                if hybrid is not None:
                    cancel = api.doc_page(job_id, run, int(p["index"]), hybrid.text, hybrid.confidence,
                                          hybrid.engine, detail=hybrid.detail(), status=hybrid.status)
                else:
                    res = lo.run_ocr(data, mime, page_no, cfg.ocr_tesseract_cmd, st.languages or "jpn",
                                     cfg.ocr_page_timeout_seconds)
                    cancel = api.doc_page(job_id, run, int(p["index"]), res.text, res.confidence, st.engine)
            except lo.LocalOcrError as e:
                if e.fatal:
                    api.doc_failed(job_id, run, str(e), True)
                    return
                cancel = api.doc_page(job_id, run, int(p["index"]), "", None, st.engine, error=str(e))
            if cancel:
                log.info("Job OCR %s dibatalkan admin", job_id)
                return
        log.info("Job OCR %s selesai: %d halaman, %.0f dtk", job_id, len(pages), time.monotonic() - t0)
    except StaleJob:
        log.info("Job OCR %s run %d basi di tengah jalan, dihentikan", job_id, run)
    except DownloadError as e:
        log.warning("Job OCR %s gagal unduh: %s", job_id, e)
        _safe_doc_failed(job_id, run, f"File sumber tidak bisa diunduh worker: {e}", False)
    except SoftTimeLimitExceeded:
        _safe_doc_failed(job_id, run, "OCR melebihi batas waktu job", False)
    except CallbackError as e:
        # hasil tidak terkirim: MANABI mengirim ulang job (run baru) setelah worker diam terlalu lama
        log.error("Job OCR %s: %s", job_id, e)
    except Exception as e:  # noqa: BLE001
        log.error("Job OCR %s error tak terduga:\n%s", job_id, traceback.format_exc())
        _safe_doc_failed(job_id, run, f"OCR gagal di AI Worker ({type(e).__name__})", False)
    finally:
        shutil.rmtree(work, ignore_errors=True)
        if not cfg.ocr_keep_models_loaded:
            try:
                from app.services import ocr_pipeline as op
                op.release_engines()
            except ImportError:
                pass


def _routes(data: bytes, mime: str) -> dict[int, dict]:
    """Manifest routing per halaman (digital/scan/mixed/blank) dari PyMuPDF. Kosong bila tidak tersedia."""
    if mime != "application/pdf" or cfg.ocr_engine == "tesseract":
        return {}
    try:
        from app.services import page_router as pr
        return {r.page: r.to_dict() for r in pr.route_document(data)}
    except Exception as e:  # noqa: BLE001 - routing gagal = setiap halaman diperlakukan scan penuh
        log.warning("Routing halaman gagal (%s), semua halaman di-OCR penuh", type(e).__name__)
        return {}


def _pipeline_cfg():
    from app.services import ocr_pipeline as op
    xs = (cfg.ocr_crosscheck_size or "").strip().lower()
    return op.PipelineConfig(model_dir=Path(cfg.ocr_model_dir), size=cfg.ocr_model_size,
                             crosscheck_size=None if xs in ("", "none", "off") else xs,
                             tesseract_cmd=cfg.ocr_tesseract_cmd or None, tesseract_lang="jpn",
                             threads=cfg.ocr_threads, download=cfg.ocr_model_download)


def _hybrid_page(data: bytes, mime: str, page_no: int, route: dict | None):
    """Pipeline hybrid PP-OCRv6. None = engine tidak tersedia/dimatikan, pemanggil memakai Tesseract (lama).
    Error tak terduga di satu halaman juga jatuh ke Tesseract supaya halaman tidak hilang."""
    if cfg.ocr_engine == "tesseract":
        return None
    from app.services import ocr_pipeline as op
    pc = _pipeline_cfg()
    if op.get_engine(pc.size, pc.model_dir, pc.threads, pc.download) is None:
        log.warning("PP-OCRv6 tidak tersedia (%s), memakai Tesseract", op.engine_error(pc.size, pc.model_dir))
        return None
    try:
        return op.process_page(data, mime, page_no, route, pc)
    except Exception:  # noqa: BLE001
        log.error("Pipeline hybrid gagal di halaman %d, fallback Tesseract:\n%s", page_no, traceback.format_exc())
        return None


def _safe_doc_failed(job_id: str, run: int, message: str, fatal: bool) -> None:
    try:
        client().doc_failed(job_id, run, message, fatal)
    except (StaleJob, CallbackError, httpx.HTTPError) as e:
        log.warning("Laporan gagal OCR %s tidak terkirim: %s", job_id, type(e).__name__)


def _safe_failed(job_id: str, attempt: int, code: str, retryable: bool, metrics: dict) -> None:
    try:
        client().failed(job_id, attempt, code, retryable, metrics)
    except (StaleJob, CallbackError, httpx.HTTPError) as e:
        log.warning("Laporan gagal untuk job %s tidak terkirim: %s", job_id, type(e).__name__)
