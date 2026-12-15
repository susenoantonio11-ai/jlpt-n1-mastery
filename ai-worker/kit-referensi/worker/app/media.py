import os, uuid, subprocess, requests
from pathlib import Path
from .config import settings
from .security import validate_media_url

def download_media(url: str, job_dir: Path) -> Path:
    validate_media_url(url)
    target = job_dir / f"source-{uuid.uuid4().hex}"
    total = 0
    with requests.get(url, stream=True, timeout=(15, settings.download_timeout_seconds)) as r:
        r.raise_for_status()
        length = int(r.headers.get("Content-Length", "0") or 0)
        if length and length > settings.max_media_bytes:
            raise ValueError("Media exceeds MAX_MEDIA_BYTES")
        with target.open("wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > settings.max_media_bytes:
                    raise ValueError("Media exceeds MAX_MEDIA_BYTES")
                f.write(chunk)
    if total == 0:
        raise ValueError("Downloaded media is empty")
    return target

def probe_duration(path: Path) -> float:
    cmd = ["ffprobe", "-v", "error", "-show_entries", "format=duration",
           "-of", "default=noprint_wrappers=1:nokey=1", str(path)]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=60)
    return float(result.stdout.strip())

def extract_audio(source: Path, target: Path) -> None:
    cmd = ["ffmpeg", "-nostdin", "-y", "-i", str(source), "-vn",
           "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(target)]
    subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=settings.job_timeout_seconds)
