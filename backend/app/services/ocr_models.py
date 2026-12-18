"""Model OCR lokal PP-OCRv6 (PaddleOCR, format ONNX) untuk AI Worker VPS. Tanpa API AI berbayar, tanpa GPU.

Model diunduh sekali ke cache model VPS (default ``/models/ocr``, volume yang sama dengan model Whisper) dan
diverifikasi SHA-256 sebelum dipakai. File yang tidak cocok tidak pernah dimuat. Model dimuat sekali per proses
worker (bukan per halaman/job).

Model PP-OCRv6 "multi" mendukung Jepang (kanji, hiragana, katakana), Inggris, Tionghoa, dan bahasa Latin lain.
Sumber: repositori model resmi RapidOCR (konversi ONNX dari PaddleOCR, Apache-2.0).

Prefetch manual (mis. saat deploy):  python -m app.services.ocr_models [/models/ocr] [small|medium|all]
"""
from __future__ import annotations

import hashlib
import os
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

BASE_URL = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx"


@dataclass(frozen=True)
class ModelFile:
    name: str
    url: str
    sha256: str
    size: int


MODELS: dict[str, ModelFile] = {m.name: m for m in [
    ModelFile("PP-OCRv6_det_small.onnx", f"{BASE_URL}/PP-OCRv6/det/PP-OCRv6_det_small.onnx",
              "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f", 9_929_594),
    ModelFile("PP-OCRv6_rec_small.onnx", f"{BASE_URL}/PP-OCRv6/rec/PP-OCRv6_rec_small.onnx",
              "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884", 21_234_383),
    ModelFile("PP-OCRv6_det_medium.onnx", f"{BASE_URL}/PP-OCRv6/det/PP-OCRv6_det_medium.onnx",
              "92078b7355007ccfffcd4c8cd441a3afd4538904d06881b29a155e1e679907c2", 62_119_454),
    ModelFile("PP-OCRv6_rec_medium.onnx", f"{BASE_URL}/PP-OCRv6/rec/PP-OCRv6_rec_medium.onnx",
              "eef444829dbbe18d7fea59a3f6eb75647518d2b3a9568d27c92e42940204894b", 76_629_984),
]}

SETS = {
    "small": ["PP-OCRv6_det_small.onnx", "PP-OCRv6_rec_small.onnx"],
    "medium": ["PP-OCRv6_det_medium.onnx", "PP-OCRv6_rec_medium.onnx"],
}


class ModelUnavailable(RuntimeError):
    pass


def default_dir() -> Path:
    return Path(os.environ.get("OCR_MODEL_DIR") or "/models/ocr")


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


_verified: set[str] = set()


def ensure(name: str, model_dir: Path | None = None, download: bool = True) -> Path:
    """Path model yang sudah terverifikasi. Mengunduh (atomik, sha256) bila belum ada dan download=True."""
    spec = MODELS[name]
    d = Path(model_dir or default_dir())
    path = d / name
    key = str(path)
    if key in _verified and path.exists():
        return path
    if path.exists():
        if path.stat().st_size == spec.size and sha256_of(path) == spec.sha256:
            _verified.add(key)
            return path
        if not download:
            raise ModelUnavailable(f"Model OCR {name} rusak (sha256 tidak cocok)")
    elif not download:
        raise ModelUnavailable(f"Model OCR {name} belum ada di {d}")
    _download(spec, path)
    _verified.add(key)
    return path


def _download(spec: ModelFile, path: Path) -> None:
    import httpx
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".dl-", dir=path.parent)
    h = hashlib.sha256()
    try:
        with os.fdopen(fd, "wb") as f, httpx.stream("GET", spec.url, follow_redirects=True,
                                                    timeout=httpx.Timeout(30.0, read=120.0)) as r:
            if r.status_code != 200:
                raise ModelUnavailable(f"Unduh model OCR {spec.name} gagal (HTTP {r.status_code})")
            for chunk in r.iter_bytes(1 << 20):
                f.write(chunk)
                h.update(chunk)
        if h.hexdigest() != spec.sha256:
            raise ModelUnavailable(f"Model OCR {spec.name} hasil unduhan tidak cocok sha256, dibuang")
        os.replace(tmp, path)
    except httpx.HTTPError as e:
        raise ModelUnavailable(f"Unduh model OCR {spec.name} gagal ({type(e).__name__})") from e
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def ensure_set(size: str, model_dir: Path | None = None, download: bool = True) -> dict[str, Path]:
    return {n: ensure(n, model_dir, download) for n in SETS[size]}


if __name__ == "__main__":  # pragma: no cover - utilitas operasional
    d = Path(sys.argv[1]) if len(sys.argv) > 1 else default_dir()
    which = sys.argv[2] if len(sys.argv) > 2 else "small"
    for s in (SETS if which == "all" else [which]):
        for n, p in ensure_set(s, d).items():
            print(f"OK {n} {p.stat().st_size} bytes")
