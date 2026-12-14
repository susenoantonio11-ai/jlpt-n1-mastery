"""Worker palsu untuk uji e2e lokal (BUKAN untuk production).

Menjalankan alur worker asli (unduh file, FFmpeg, Silero VAD, chunk, segmentasi topik, simpan ke DB),
tetapi mesin ASR dan embedding diganti versi deterministik karena model Whisper dan Sentence Transformers
butuh unduhan dari Hugging Face. Teks "transkrip" diambil berurutan dari file naskah (satu kalimat per
wilayah ucapan), jadi hasilnya bisa dicek oleh skrip e2e.

Pakai:  python -m scripts.e2e_fake_worker --script naskah.txt [--once]
Format naskah: satu kalimat per baris, diawali kode bahasa: "id|Hari ini ..." atau "ja|今日は ...".
"""
import argparse
import hashlib
import os
import sys
import time

import numpy as np


def main() -> None:
    if os.environ.get("ENVIRONMENT") == "production":
        sys.exit("e2e_fake_worker tidak boleh dijalankan di production")
    ap = argparse.ArgumentParser()
    ap.add_argument("--script", required=True)
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--timeout", type=float, default=120)
    args = ap.parse_args()
    lines = [ln.strip().split("|", 1) for ln in open(args.script, encoding="utf-8") if "|" in ln]

    from faster_whisper.vad import VadOptions, get_speech_timestamps

    from app.db.session import SessionLocal
    from app.worker.asr import LanguageGuess, RawSegment
    from app.worker.config import WorkerSettings
    from app.worker.jobs import claim_next
    from app.worker.runner import Worker

    class ScriptEngine:
        """Wilayah ucapan ke-n dalam audio = kalimat ke-n dari naskah."""

        def __init__(self):
            self.i = 0

        def detect_language(self, audio):
            lang = lines[min(self.i, len(lines) - 1)][0]
            return LanguageGuess(lang, 0.95, {"id": 0.95 if lang == "id" else 0.05, "ja": 0.95 if lang == "ja" else 0.05})

        def transcribe(self, audio, language, should_stop=None):
            regs = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=1000, speech_pad_ms=100))
            for r in regs:
                if self.i >= len(lines):
                    return
                _lang, text = lines[self.i]
                self.i += 1
                yield RawSegment(r["start"] / 16000, r["end"] / 16000, text, 0.42 if "?" in text else 0.9, -0.1, 0.01)

    class HashEmbedder:
        """Bag of character bigram ter-hash: kalimat berkosakata sama -> vektor mirip."""

        def encode(self, texts):
            out = np.zeros((len(texts), 256))
            for k, t in enumerate(texts):
                t = t.lower()
                for a, b in zip(t, t[1:], strict=False):
                    if a.isspace() or b.isspace():
                        continue
                    out[k, int(hashlib.md5((a + b).encode()).hexdigest(), 16) % 256] += 1
            n = np.linalg.norm(out, axis=1, keepdims=True)
            n[n == 0] = 1
            return out / n

    cfg = WorkerSettings(tmp_dir="/tmp/manabi-e2e-worker", language_window_seconds=1.0, topic_min_seconds=8,
                         topic_window=2, topic_min_depth=0.05, worker_id="e2e-fake")
    deadline = time.time() + args.timeout
    while time.time() < deadline:
        w = Worker(cfg)
        w.engines["small"] = w.engines["medium"] = ScriptEngine()
        w.embedder = HashEmbedder()
        with SessionLocal() as db:
            job = claim_next(db, cfg.worker_id, ["small", "medium"])
        if job is None:
            time.sleep(1)
            continue
        w.engines["small"] = w.engines["medium"] = ScriptEngine()
        w.process(job.id)
        print(f"processed {job.id}", flush=True)
        if args.once:
            return
    sys.exit("timeout: tidak ada job")


if __name__ == "__main__":
    main()
