"""Inti pemrosesan satu job transkripsi, dipakai bersama oleh dua mode worker.

- Mode database (`app.worker.runner`, development): job diklaim langsung dari tabel transcription_jobs.
- Mode push + callback (`app.worker.remote`, VPS produksi): job dikirim MANABI lewat HTTPS, hasil dikirim
  balik ke endpoint internal. Worker tidak memegang kredensial database.

Modul ini tidak mengimpor app.db sehingga aman dipakai di VPS tanpa DATABASE_URL.
"""
import logging
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import psutil

from app.worker import audio as au
from app.worker.asr import MODEL_RAM_MB, FasterWhisperEngine, SentenceEmbedder
from app.worker.config import WorkerSettings
from app.worker.pipeline import Progress, build_topics, transcribe_wav

log = logging.getLogger("manabi.worker")


class PermanentError(RuntimeError):
    """Kesalahan yang tidak akan hilang bila dicoba ulang (durasi terlalu panjang, file dihapus)."""

    def __init__(self, message: str, code: str = "PROCESSING_FAILED"):
        super().__init__(message)
        self.code = code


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


@dataclass
class JobSpec:
    language: str          # auto | id | ja
    model: str             # small | medium
    enable_topics: bool


class ModelPool:
    """Model Whisper dan embedding yang dimuat sekali lalu dipakai ulang antar job.

    Hanya satu model Whisper berada di memori: model lain dilepas lebih dulu sebelum memuat yang baru.
    """

    def __init__(self, cfg: WorkerSettings):
        self.cfg = cfg
        self.engines: dict[str, FasterWhisperEngine] = {}
        self.embedder: SentenceEmbedder | None = None

    def engine(self, size: str) -> FasterWhisperEngine:
        if size not in self.engines:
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


def run_pipeline(cfg: WorkerSettings, models: ModelPool, src: Path, work: Path, spec: JobSpec,
                 progress: Progress, timings: dict[str, float], t0: float) -> tuple[list[dict], list[dict], dict]:
    """FFmpeg -> VAD + chunk -> faster-whisper -> segmentasi topik. Mengisi `timings` selama berjalan.

    Mengembalikan (segmen, topik, metadata). Melempar PermanentError, au.AudioError, atau Cancelled.
    """
    info = au.probe(src)
    if info["duration"] > cfg.max_media_seconds:
        raise PermanentError(f"Durasi media melebihi batas {int(cfg.max_media_seconds // 60)} menit", "MEDIA_TOO_LONG")
    progress.check()
    progress("extracting", 5, "Ekstraksi audio 16 kHz mono dengan FFmpeg", force=True)
    wav = work / "audio_16k_mono.wav"
    norm = au.extract_wav(src, wav, cfg.audio_normalize)
    if src.parent == work:
        src.unlink(missing_ok=True)  # salinan unduhan tidak diperlukan lagi
    timings["extract_s"] = round(time.monotonic() - t0, 1)

    t1 = time.monotonic()
    engine = models.engine(spec.model)
    timings["model_load_s"] = round(time.monotonic() - t1, 1)
    t2 = time.monotonic()
    segments, meta = transcribe_wav(wav, engine, spec.language, progress, cfg.chunk_seconds,
                                    cfg.vad_min_silence_ms, cfg.language_window_seconds)
    timings["transcribe_s"] = round(time.monotonic() - t2, 1)
    progress.check()

    topics: list[dict] = []
    if spec.enable_topics and segments:
        progress("segmenting", 88, "Segmentasi topik (embedding + perubahan konteks)", force=True)
        t3 = time.monotonic()
        from app.services.topic_segmentation import SegmentationConfig
        topics = build_topics(segments, models.get_embedder(), SegmentationConfig(
            window=cfg.topic_window, depth_std_factor=cfg.topic_depth_std_factor,
            min_depth=cfg.topic_min_depth, min_topic_seconds=cfg.topic_min_seconds,
            max_topic_seconds=cfg.topic_max_seconds))
        timings["segment_s"] = round(time.monotonic() - t3, 1)
    progress.check()
    meta.update({"audio": {**norm, "has_video": info["has_video"], "sample_rate": au.SR, "channels": 1},
                 "model": {"whisper": spec.model, "compute_type": cfg.whisper_compute_type,
                           "beam_size": cfg.whisper_beam_size,
                           "embedding": cfg.embedding_model if spec.enable_topics else None},
                 "worker_id": cfg.worker_id})
    return segments, topics, meta


def final_metrics(timings: dict, mon: ResourceMonitor, t0: float, duration: float) -> dict:
    total = time.monotonic() - t0
    return {**timings, **mon.summary(), "total_s": round(total, 1),
            "realtime_factor": round(total / max(1.0, duration), 3)}


def sweep_tmp(cfg: WorkerSettings) -> None:
    import shutil
    root = Path(cfg.tmp_dir)
    root.mkdir(parents=True, exist_ok=True)
    limit = time.time() - cfg.tmp_max_age_hours * 3600
    for p in root.iterdir():
        try:
            if p.stat().st_mtime < limit:
                shutil.rmtree(p, ignore_errors=True)
        except OSError:
            pass
