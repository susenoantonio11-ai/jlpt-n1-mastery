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
import threading
import time
import traceback
from pathlib import Path

import psutil

from app.db.session import SessionLocal
from app.models import MediaAsset
from app.services.storage import StorageError, get_storage
from app.worker import audio as au
from app.worker.asr import MODEL_RAM_MB, FasterWhisperEngine, SentenceEmbedder
from app.worker.config import WorkerSettings, get_worker_settings
from app.worker.jobs import (
    cancel_requested, claim_next, mark_cancelled, mark_failed, recover_stale, report, requeue, save_result,
)
from app.worker.pipeline import Cancelled, Progress, build_topics, transcribe_wav

log = logging.getLogger("manabi.worker")


class ResourceMonitor:
    """Mengambil sampel RAM (RSS) dan CPU proses worker selama job berjalan."""

    def __init__(self, interval: float = 2.0):
        self.proc = psutil.Process()
        self.interval = interval
        self.peak_rss = 0
        self.cpu_samples: list[float] = []
        self._stop = threading.Event()
        self._t: threading.Thread | None = None

    def __enter__(self):
        self.proc.cpu_percent(None)
        self._t = threading.Thread(target=self._run, daemon=True)
        self._t.start()
        return self

    def _run(self):
        while not self._stop.wait(self.interval):
            try:
                self.peak_rss = max(self.peak_rss, self.proc.memory_info().rss)
                self.cpu_samples.append(self.proc.cpu_percent(None))
            except psutil.Error:
                pass

    def __exit__(self, *exc):
        self._stop.set()
        if self._t:
            self._t.join(timeout=5)
        self.peak_rss = max(self.peak_rss, self.proc.memory_info().rss)

    def summary(self) -> dict:
        try:
            self.peak_rss = max(self.peak_rss, self.proc.memory_info().rss)
        except psutil.Error:
            pass
        cpu = self.cpu_samples or [0.0]
        return {"peak_rss_mb": round(self.peak_rss / 1048576, 1), "cpu_avg_percent": round(sum(cpu) / len(cpu), 1),
                "cpu_max_percent": round(max(cpu), 1), "cpu_count": psutil.cpu_count()}


class Worker:
    def __init__(self, cfg: WorkerSettings):
        self.cfg = cfg
        self.engines: dict[str, FasterWhisperEngine] = {}
        self.embedder: SentenceEmbedder | None = None
        self.stopping = False

    # ---------------------------------------------------------------- resources
    def engine(self, size: str) -> FasterWhisperEngine:
        if size not in self.engines:
            # hanya satu model Whisper di memori: lepaskan model lain sebelum memuat
            self.engines.clear()
            log.info("Memuat model Whisper %s (%s, %s)", size, self.cfg.whisper_device, self.cfg.whisper_compute_type)
            self.engines[size] = FasterWhisperEngine(size, self.cfg.whisper_device, self.cfg.whisper_compute_type,
                                                     self.cfg.whisper_cpu_threads, self.cfg.model_cache_dir,
                                                     self.cfg.whisper_beam_size)
        return self.engines[size]

    def get_embedder(self) -> SentenceEmbedder:
        if self.embedder is None:
            log.info("Memuat model embedding %s", self.cfg.embedding_model)
            self.embedder = SentenceEmbedder(self.cfg.embedding_model, self.cfg.model_cache_dir)
        return self.embedder

    def ram_ok(self) -> bool:
        need = max(MODEL_RAM_MB.get(m, 1500) for m in self.cfg.models)
        loaded = any(self.engines)
        avail = psutil.virtual_memory().available / 1048576
        return avail >= self.cfg.min_free_ram_mb + (0 if loaded else need)

    def sweep_tmp(self) -> None:
        root = Path(self.cfg.tmp_dir)
        root.mkdir(parents=True, exist_ok=True)
        limit = time.time() - self.cfg.tmp_max_age_hours * 3600
        for p in root.iterdir():
            try:
                if p.stat().st_mtime < limit:
                    shutil.rmtree(p, ignore_errors=True)
            except OSError:
                pass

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
                info = au.probe(src)
                if info["duration"] > cfg.max_media_seconds:
                    raise PermanentError(f"Durasi media melebihi batas {int(cfg.max_media_seconds // 60)} menit")
                progress.check()
                progress("extracting", 5, "Ekstraksi audio 16 kHz mono dengan FFmpeg", force=True)
                wav = work / "audio_16k_mono.wav"
                norm = au.extract_wav(src, wav, cfg.audio_normalize)
                if src.parent == work:
                    src.unlink(missing_ok=True)  # salinan unduhan tidak diperlukan lagi
                timings["extract_s"] = round(time.monotonic() - t0, 1)

                t1 = time.monotonic()
                engine = self.engine(job.model_name)
                timings["model_load_s"] = round(time.monotonic() - t1, 1)
                t2 = time.monotonic()
                segments, meta = transcribe_wav(wav, engine, job.language, progress, cfg.chunk_seconds,
                                                cfg.vad_min_silence_ms, cfg.language_window_seconds)
                timings["transcribe_s"] = round(time.monotonic() - t2, 1)
                progress.check()

                topics: list[dict] = []
                if job.enable_topics and segments:
                    progress("segmenting", 88, "Segmentasi topik (embedding + perubahan konteks)", force=True)
                    t3 = time.monotonic()
                    from app.services.topic_segmentation import SegmentationConfig
                    topics = build_topics(segments, self.get_embedder(), SegmentationConfig(
                        window=cfg.topic_window, depth_std_factor=cfg.topic_depth_std_factor,
                        min_depth=cfg.topic_min_depth, min_topic_seconds=cfg.topic_min_seconds,
                        max_topic_seconds=cfg.topic_max_seconds))
                    timings["segment_s"] = round(time.monotonic() - t3, 1)
                progress.check()
                progress("segmenting", 97, "Menyimpan hasil", force=True)
                meta.update({"audio": {**norm, "has_video": info["has_video"], "sample_rate": au.SR, "channels": 1},
                             "model": {"whisper": job.model_name, "compute_type": cfg.whisper_compute_type,
                                       "beam_size": cfg.whisper_beam_size,
                                       "embedding": cfg.embedding_model if job.enable_topics else None},
                             "worker_id": cfg.worker_id})
                metrics = {**timings, **mon.summary(), "total_s": round(time.monotonic() - t0, 1),
                           "realtime_factor": round((time.monotonic() - t0) / max(1.0, meta["duration"]), 3)}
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


class PermanentError(RuntimeError):
    pass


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
