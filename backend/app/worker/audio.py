"""Pra-pemrosesan audio untuk ASR: FFmpeg, deteksi suara (Silero VAD), dan rencana potongan (chunk).

Prinsip:
- File sumber tidak pernah diubah. FFmpeg menulis salinan WAV PCM 16 kHz mono ke folder sementara job.
- Audio dibaca per jendela dari WAV dengan modul `wave` (stdlib), bukan dimuat seluruhnya ke RAM.
  Video 60 menit hanya diproses sebagai trek audionya (FFmpeg -vn), video tidak pernah didekode penuh.
- Batas chunk diletakkan di tengah jeda (hasil VAD), bukan di tengah ucapan. Karena tidak ada ucapan yang
  terpotong, chunk tidak perlu overlap dan tidak ada kalimat yang hilang atau terduplikasi di batas chunk.
  Bila ada ucapan tanpa jeda lebih panjang dari batas keras, potongan diletakkan di titik energi terendah.
"""
import json
import logging
import math
import re
import subprocess
import wave
from dataclasses import dataclass
from pathlib import Path

import numpy as np

log = logging.getLogger("manabi.worker.audio")
SR = 16000


class AudioError(RuntimeError):
    pass


def _run(cmd: list[str], timeout: int) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(cmd, check=True, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError as e:
        raise AudioError(f"{cmd[0]} tidak terpasang di worker") from e
    except subprocess.CalledProcessError as e:
        tail = (e.stderr or "").strip().splitlines()[-3:]
        raise AudioError(f"{cmd[0]} gagal: {' | '.join(tail)[:300]}") from e
    except subprocess.TimeoutExpired as e:
        raise AudioError(f"{cmd[0]} melewati batas waktu {timeout} detik") from e


def probe(path: Path) -> dict:
    """Durasi dan jumlah stream audio/video (ffprobe)."""
    r = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type",
              "-of", "json", str(path)], timeout=120)
    info = json.loads(r.stdout or "{}")
    types = [s.get("codec_type") for s in info.get("streams", [])]
    dur = float(info.get("format", {}).get("duration") or 0.0)
    if "audio" not in types:
        raise AudioError("File tidak memiliki trek audio")
    return {"duration": dur, "has_video": "video" in types}


def mean_volume_db(path: Path, timeout: int = 1800) -> float | None:
    r = _run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-vn", "-af", "volumedetect",
              "-f", "null", "-"], timeout=timeout)
    m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", r.stderr or "")
    return float(m.group(1)) if m else None


def extract_wav(src: Path, dst: Path, normalize: str = "auto", quiet_db: float = -30.0,
                timeout: int = 3600) -> dict:
    """Ekstrak trek audio ke WAV 16 kHz mono PCM s16le.

    normalize: "off" | "on" | "auto" (loudnorm hanya bila rata-rata volume di bawah quiet_db).
    """
    applied = False
    vol = None
    if normalize == "on":
        applied = True
    elif normalize == "auto":
        vol = mean_volume_db(src, timeout)
        applied = vol is not None and vol < quiet_db
    af = ["-af", "loudnorm=I=-18:TP=-2:LRA=11"] if applied else []
    _run(["ffmpeg", "-hide_banner", "-nostdin", "-y", "-i", str(src), "-vn", "-sn", "-dn", "-ac", "1",
          "-ar", str(SR), *af, "-c:a", "pcm_s16le", str(dst)], timeout=timeout)
    return {"normalized": applied, "mean_volume_db": vol}


def wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / w.getframerate()


def read_window(path: Path, start: float, end: float) -> np.ndarray:
    """Potongan audio [start, end) detik sebagai float32 -1..1 (hanya bagian itu yang dibaca)."""
    with wave.open(str(path), "rb") as w:
        if w.getframerate() != SR or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise AudioError("WAV kerja harus 16 kHz mono 16-bit")
        total = w.getnframes()
        a = max(0, min(total, int(round(start * SR))))
        b = max(a, min(total, int(round(end * SR))))
        w.setpos(a)
        raw = w.readframes(b - a)
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def speech_regions(path: Path, block_seconds: float = 600.0, min_silence_ms: int = 500,
                   threshold: float = 0.5) -> list[tuple[float, float]]:
    """Wilayah ucapan [(mulai, selesai)] detik dengan Silero VAD (model ONNX bawaan faster-whisper).

    Diproses per blok agar RAM tetap kecil. Wilayah yang terpotong di batas blok digabung lagi.
    """
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    opts = VadOptions(threshold=threshold, min_silence_duration_ms=min_silence_ms, speech_pad_ms=200)
    total = wav_duration(path)
    out: list[tuple[float, float]] = []
    t = 0.0
    while t < total:
        end = min(total, t + block_seconds)
        audio = read_window(path, t, end)
        for ts in get_speech_timestamps(audio, opts, sampling_rate=SR):
            s, e = t + ts["start"] / SR, t + ts["end"] / SR
            if out and s - out[-1][1] < min_silence_ms / 1000:
                out[-1] = (out[-1][0], max(out[-1][1], e))
            else:
                out.append((s, e))
        t = end
    return out


def quietest_point(path: Path, start: float, end: float, frame: float = 0.1) -> float:
    """Waktu (detik) dengan energi RMS terendah di [start, end), untuk potongan darurat."""
    audio = read_window(path, start, end)
    n = int(frame * SR)
    if len(audio) < 2 * n:
        return (start + end) / 2
    k = len(audio) // n
    rms = np.sqrt((audio[: k * n].reshape(k, n) ** 2).mean(axis=1))
    return start + (int(np.argmin(rms)) + 0.5) * frame


@dataclass
class Chunk:
    start: float
    end: float
    regions: list[tuple[float, float]]  # wilayah ucapan di dalam chunk (detik absolut)


def plan_chunks(regions: list[tuple[float, float]], duration: float, target: float = 600.0,
                hard_max: float = 900.0, quiet=None) -> list[Chunk]:
    """Kelompokkan wilayah ucapan menjadi chunk sekitar `target` detik, dipotong di tengah jeda.

    `quiet(a, b)` mengembalikan titik potong darurat untuk ucapan tanpa jeda yang lebih panjang
    dari hard_max. Chunk tanpa ucapan dilewati (jeda panjang tidak dikirim ke model).
    """
    regs: list[tuple[float, float]] = []
    for s, e in regions:  # pecah ucapan sangat panjang di titik paling sunyi
        while e - s > hard_max:
            cut = quiet(s + target * 0.8, s + hard_max) if quiet else s + target
            cut = min(max(cut, s + 1.0), e - 1.0)
            regs.append((s, cut))
            s = cut
        regs.append((s, e))
    chunks: list[Chunk] = []
    cur: list[tuple[float, float]] = []
    cstart = 0.0
    for i, (s, e) in enumerate(regs):
        if cur and e - cstart > hard_max:  # wilayah ini membuat chunk terlalu panjang: tutup dulu
            cut = (cur[-1][1] + s) / 2
            chunks.append(Chunk(start=cstart, end=cut, regions=cur))
            cur = []
        if not cur:
            cstart = max(0.0, s if not chunks else chunks[-1].end)
        cur.append((s, e))
        nxt = regs[i + 1][0] if i + 1 < len(regs) else None
        if nxt is None or e - cstart >= target:
            cut = duration if nxt is None else (e + nxt) / 2  # tengah jeda
            chunks.append(Chunk(start=cstart, end=max(cut, e), regions=cur))
            cur = []
    return chunks


def language_windows(regions: list[tuple[float, float]], target: float = 30.0) -> list[tuple[float, float]]:
    """Jendela ~30 dtk ucapan (dipotong di jeda) untuk deteksi bahasa per bagian."""
    out: list[tuple[float, float]] = []
    cur_s = None
    cur_e = 0.0
    for s, e in regions:
        if cur_s is None:
            cur_s = s
        cur_e = e
        if cur_e - cur_s >= target:
            out.append((cur_s, cur_e))
            cur_s = None
    if cur_s is not None:
        if out and cur_e - cur_s < target / 3:
            out[-1] = (out[-1][0], cur_e)
        else:
            out.append((cur_s, cur_e))
    return out


def fmt_seconds(x: float) -> str:
    x = max(0, int(math.floor(x)))
    return f"{x // 3600:d}:{x % 3600 // 60:02d}:{x % 60:02d}"
