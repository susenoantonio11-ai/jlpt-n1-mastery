"""Alur pemrosesan satu job: WAV kerja -> VAD -> chunk -> deteksi bahasa -> ASR -> rapikan -> topik.

Fungsi di sini tidak menyentuh database. Mesin ASR dan embedder disuntikkan (protokol sederhana) sehingga
alur ini bisa diuji dengan mesin palsu tanpa mengunduh model.
"""
import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from app.services import transcript_text as tt
from app.worker import audio as au
from app.worker.asr import LanguageGuess, RawSegment

log = logging.getLogger("manabi.worker.pipeline")


class Cancelled(Exception):
    pass


@dataclass
class Progress:
    """Pelapor progres ke DB dengan pembatasan frekuensi. update(status, persen, pesan)."""
    report: Callable[[str, int, str], None]
    is_cancelled: Callable[[], bool]
    min_interval: float = 3.0
    _last: float = field(default=0.0)
    _last_pct: int = field(default=-1)

    def __call__(self, status: str, pct: int, msg: str, force: bool = False) -> None:
        now = time.monotonic()
        if force or pct != self._last_pct and now - self._last >= self.min_interval:
            self.report(status, max(0, min(100, pct)), msg[:160])
            self._last, self._last_pct = now, pct

    def check(self) -> None:
        if self.is_cancelled():
            raise Cancelled()


def _norm(t: str) -> str:
    return re.sub(r"[\s。、,.!?！？「」『』\"']+", "", t).lower()


def clean_segments(segs: list[dict]) -> list[dict]:
    """Urutkan, buang teks kosong, rapikan tumpang tindih, dan buang duplikat persis yang bertumpuk waktu."""
    segs = sorted((s for s in segs if s["text"].strip()), key=lambda s: (s["start_time"], s["end_time"]))
    out: list[dict] = []
    for s in segs:
        s = {**s, "start_time": round(max(0.0, s["start_time"]), 3), "end_time": round(s["end_time"], 3)}
        if s["end_time"] < s["start_time"]:
            s["end_time"] = s["start_time"]
        if out:
            p = out[-1]
            if _norm(p["text"]) == _norm(s["text"]) and s["start_time"] < p["end_time"] + 1.0:
                p["end_time"] = max(p["end_time"], s["end_time"])  # duplikat dari batas proses
                continue
            if s["start_time"] < p["end_time"]:
                # tumpang tindih kecil: potong akhir segmen sebelumnya, urutan waktu tetap valid
                p["end_time"] = max(p["start_time"], s["start_time"])
        out.append(s)
    for i, s in enumerate(out):
        s["sequence_number"] = i
    return out


def _runs_for_chunk(chunk: au.Chunk, wav: Path, engine, language: str, last_lang: list[str],
                    lang_log: list[dict], window: float = 30.0) -> list[tuple[float, float, str]]:
    """Bagian chunk dengan bahasa yang sama: [(mulai, selesai, bahasa)]."""
    if language in ("id", "ja"):
        return [(chunk.start, chunk.end, language)]
    windows = au.language_windows(chunk.regions, window)
    runs: list[list] = []
    for i, (s, e) in enumerate(windows):
        guess: LanguageGuess = engine.detect_language(au.read_window(wav, s, min(e, s + 30.0)))
        lang = guess.language
        if guess.probability < 0.6 and last_lang:
            lang = last_lang[0]  # tidak yakin: ikuti bagian sebelumnya
        last_lang[:] = [lang]
        lang_log.append({"start": round(s, 2), "end": round(e, 2), "language": lang,
                         "p_id": round(guess.probs.get("id", 0.0), 3), "p_ja": round(guess.probs.get("ja", 0.0), 3)})
        a = chunk.start if i == 0 else (windows[i - 1][1] + s) / 2
        b = chunk.end if i == len(windows) - 1 else (e + windows[i + 1][0]) / 2
        if runs and runs[-1][2] == lang:
            runs[-1][1] = b
        else:
            runs.append([a, b, lang])
    return [tuple(r) for r in runs] or [(chunk.start, chunk.end, "id")]


def transcribe_wav(wav: Path, engine, language: str, progress: Progress, chunk_seconds: float = 600.0,
                   vad_min_silence_ms: int = 500, language_window: float = 30.0) -> tuple[list[dict], dict]:
    duration = au.wav_duration(wav)
    progress("extracting", 8, "Mendeteksi bagian yang berisi suara (VAD)", force=True)
    regions = au.speech_regions(wav, min_silence_ms=vad_min_silence_ms)
    speech = sum(e - s for s, e in regions)
    chunks = au.plan_chunks(regions, duration, target=chunk_seconds, hard_max=chunk_seconds * 1.5,
                            quiet=lambda a, b: au.quietest_point(wav, a, b))
    meta = {"duration": round(duration, 2), "speech_seconds": round(speech, 2), "chunks": len(chunks),
            "chunk_bounds": [[round(c.start, 2), round(c.end, 2)] for c in chunks], "language_windows": []}
    segs: list[dict] = []
    last_lang: list[str] = []
    for ci, ch in enumerate(chunks):
        progress.check()
        for a, b, lang in _runs_for_chunk(ch, wav, engine, language, last_lang, meta["language_windows"],
                                         language_window):
            audio = au.read_window(wav, a, b)
            run_segs: list[RawSegment] = []
            for rs in engine.transcribe(audio, lang, should_stop=progress.is_cancelled):
                run_segs.append(rs)
                done = min(duration, a + rs.end)
                progress("transcribing", 10 + int(75 * done / max(1.0, duration)),
                         f"Transkripsi chunk {ci + 1}/{len(chunks)} ({au.fmt_seconds(done)} / {au.fmt_seconds(duration)})")
            progress.check()
            for rs in run_segs:
                st, en = a + rs.start, min(b, a + rs.end)
                segs.append({"start_time": st, "end_time": max(st, en), "text": rs.text,
                             "confidence": rs.confidence,
                             "language": tt.script_language(rs.text) or (lang if lang in ("id", "ja") else None)})
    cleaned = clean_segments(segs)
    meta["raw_segments"] = len(segs)
    meta["segments"] = len(cleaned)
    return cleaned, meta


def build_topics(segments: list[dict], embedder, cfg=None) -> list[dict]:
    from app.services.topic_segmentation import SegmentationConfig, segment_topics
    if not segments:
        return []
    emb = embedder.encode([s["text"] for s in segments])
    return segment_topics(segments, emb, cfg or SegmentationConfig())
