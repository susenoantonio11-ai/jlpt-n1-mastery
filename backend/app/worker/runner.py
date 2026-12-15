"""Loop worker: pulihkan job macet, klaim job, proses, simpan, ulangi. Satu job dalam satu waktu per proses.

Kontrol konkurensi: setiap proses worker hanya memproses satu job, model Whisper dimuat sekali dan dipakai
ulang, dan job baru hanya diklaim bila sisa RAM cukup untuk model yang diminta. Untuk menambah paralelisme,
jalankan lebih dari satu proses (mis. `docker compose up --scale worker=2`) setelah mengukur RAM puncak.
"""
import logging
import os
import shutil
import signal
import tempfile
import time
import traceback
from pathlib import Path

import psutil

from app.db.session import SessionLocal
from app.models import MediaAsset
from app.services.storage import StorageError, get_storage
from app.worker import audio as au
from app.worker.config import WorkerSettings, get_worker_settings
from app.worker.core import (
    JobSpec,
    ModelPool,
    PermanentError,
    ResourceMonitor,
    final_metrics,
    run_pipeline,
)
from app.worker.core import sweep_tmp as _sweep_tmp
from app.worker.jobs import (
    cancel_requested,
    claim_next,
    mark_cancelled,
    mark_failed,
    recover_stale,
    report,
    requeue,
    save_result,
)
from app.worker.pipeline import Cancelled, Progress

log = logging.getLogger("manabi.worker")


class Worker:
    def __init__(self, cfg: WorkerSettings):
        self.cfg = cfg
        self.models = ModelPool(cfg)
        self.stopping = False

    # ---------------------------------------------------------------- resources
    @property
    def engines(self):
        return self.models.engines

    @property
    def embedder(self):
        return self.models.embedder

    @embedder.setter
    def embedder(self, value):
        self.models.embedder = value

    def ram_ok(self) -> bool:
        return self.models.ram_ok()

    def sweep_tmp(self) -> None:
        _sweep_tmp(self.cfg)

    # ---------------------------------------------------------------- job
    def fetch_source(self, media: MediaAsset, work: Path) -> Path:
        storage = get_storage(media.storage_backend)
        if media.storage_backend == "local":
            return storage.path_of(media.storage_key)
        dst = work / f"source{Path(media.filename).suffix.lower()[:8] or '.bin'}"
        storage.download_to(media.storage_key, dst)
        return dst

    def process(self, job_id) -> None:
        cfg = self.cfg
        timings: dict[str, float] = {}
        Path(cfg.tmp_dir).mkdir(parents=True, exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix=f"job-{job_id}-", dir=cfg.tmp_dir))
        mon = ResourceMonitor()
        with SessionLocal() as db, mon:
            from app.models import TranscriptionJob
            job = db.get(TranscriptionJob, job_id)
            progress = Progress(report=lambda st, pct, msg: report(db, job.id, st, pct, msg),
                                is_cancelled=lambda: self.stopping or cancel_requested(db, job.id))
            try:
                t0 = time.monotonic()
                progress.check()
                media = db.get(MediaAsset, job.media_id)
                if media is None:
                    raise PermanentError("File media sumber sudah dihapus")
                progress("extracting", 2, "Mengunduh file sumber", force=True)
                src = self.fetch_source(media, work)
                segments, topics, meta = run_pipeline(
                    cfg, self.models, src, work, JobSpec(job.language, job.model_name, job.enable_topics),
                    progress, timings, t0)
                progress("segmenting", 97, "Menyimpan hasil", force=True)
                metrics = final_metrics(timings, mon, t0, meta["duration"])
                save_result(db, job, segments, topics, meta, metrics)
                log.info("Job %s selesai: %d segmen, %d topik, %s", job.id, len(segments), len(topics), metrics)
            except Cancelled:
                db.rollback()
                if self.stopping and not cancel_requested(db, job.id):
                    requeue(db, job.id, "Worker dimatikan, job dikembalikan ke antrean")
                    log.info("Job %s dikembalikan ke antrean karena worker berhenti", job.id)
                else:
                    mark_cancelled(db, job.id)
                    log.info("Job %s dibatalkan", job.id)
            except PermanentError as e:
                db.rollback()
                mark_failed(db, job.id, str(e), retryable=False, metrics={**timings, **mon.summary()})
                log.warning("Job %s gagal: %s", job.id, e)
            except (au.AudioError, StorageError) as e:
                db.rollback()
                st = mark_failed(db, job.id, str(e), retryable=isinstance(e, StorageError),
                                 metrics={**timings, **mon.summary()})
                log.warning("Job %s gagal (%s): %s", job.id, st, e)
            except Exception as e:  # noqa: BLE001
                db.rollback()
                log.error("Job %s error tak terduga:\n%s", job.id, traceback.format_exc())
                mark_failed(db, job.id, f"Kesalahan worker: {type(e).__name__}: {str(e)[:300]}", retryable=True,
                            metrics={**timings, **mon.summary()})
            finally:
                shutil.rmtree(work, ignore_errors=True)

    # ---------------------------------------------------------------- loop
    def run_forever(self) -> None:
        cfg = self.cfg
        Path(cfg.tmp_dir).mkdir(parents=True, exist_ok=True)
        self.sweep_tmp()
        log.info("Worker %s siap (model: %s, CPU: %s, RAM tersedia: %d MB)", cfg.worker_id, cfg.models,
                 psutil.cpu_count(), psutil.virtual_memory().available // 1048576)
        last_recover = 0.0
        while not self.stopping:
            try:
                if time.monotonic() - last_recover > 60:
                    with SessionLocal() as db:
                        n = recover_stale(db, cfg.stale_seconds)
                        if n:
                            log.warning("%d job macet dipulihkan", n)
                    self.sweep_tmp()
                    last_recover = time.monotonic()
                if not self.ram_ok():
                    log.warning("RAM tersedia kurang, menunda klaim job")
                    time.sleep(cfg.poll_seconds * 4)
                    continue
                with SessionLocal() as db:
                    job = claim_next(db, cfg.worker_id, cfg.models)
                if job is None:
                    time.sleep(cfg.poll_seconds)
                    continue
                log.info("Mengambil job %s (media %s, bahasa %s, model %s, percobaan %d)", job.id, job.media_id,
                         job.language, job.model_name, job.attempts)
                self.process(job.id)
            except Exception:  # noqa: BLE001  koneksi DB putus, dsb: tunggu lalu lanjut
                log.error("Loop worker error:\n%s", traceback.format_exc())
                time.sleep(cfg.poll_seconds * 2)


def main() -> None:
    cfg = get_worker_settings()
    logging.basicConfig(level=cfg.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
    w = Worker(cfg)

    def stop(*_):
        log.info("Sinyal berhenti diterima, job berjalan akan dikembalikan ke antrean")
        w.stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    w.run_forever()
