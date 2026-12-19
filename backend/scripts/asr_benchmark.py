"""Ukur akurasi Whisper lokal (CER) terhadap transkrip rujukan buatan manusia.

Tidak mencetak isi transkrip (bisa berupa teks ujian berhak cipta): hanya angka.

Dua langkah:

1. Ekspor pasangan audio + rujukan dari DB (jalankan di container backend):
     python -m scripts.asr_benchmark export /tmp/asrbench
   Sumber rujukan: media audio yang skripnya ditulis/ditempel manusia (transcript_origin kosong, "user" atau
   "verified") dan transkrip Whisper yang segmennya sudah dikoreksi manusia. Hasil: <id>.audio + <id>.ref.json.

2. Jalankan benchmark (di container worker, yang punya faster-whisper):
     python -m scripts.asr_benchmark run /tmp/asrbench --configs small:5 medium:5 medium:5:prompt \
         --max-seconds 600
   Format config: model:beam[:prompt][:novad]. Hasil JSON per config dicetak (CER, waktu, RAM puncak).
"""
from __future__ import annotations

import argparse
import json
import re
import resource
import sys
import time
import unicodedata
from pathlib import Path

# Kosakata pendek yang sering muncul di audio JLPT. Dipakai sebagai initial_prompt (gaya + ejaan), bukan isi soal.
JLPT_PROMPT = ("これから聴解試験を始めます。問題用紙を開けてください。1番、2番。男の人と女の人が話しています。"
               "女の人はこのあと何をしますか。最もよいものを一つ選んでください。")

_SPEAKER = re.compile(r"^\s*[^\s：:]{1,8}[：:]")
_DROP = re.compile(r"[\s\u3000、。，．,.!?！？「」『』（）()\[\]【】・…‥〜～ー―\-:：;；\"'“”‘’♪]+")


def normalize(text: str) -> str:
    lines = [_SPEAKER.sub("", ln) for ln in unicodedata.normalize("NFKC", text).splitlines()]
    return _DROP.sub("", "".join(lines)).lower()


def edit_distance(a: str, b: str) -> int:
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def cer(ref: str, hyp: str) -> float:
    r, h = normalize(ref), normalize(hyp)
    return edit_distance(r, h) / max(1, len(r))


# ---------------------------------------------------------------- export (container backend)
def export(out: Path) -> None:
    from sqlalchemy import select

    from app.db.session import SessionLocal
    from app.models import MediaAsset, Transcript, TranscriptSegment
    from app.models.enums import MediaKind
    from app.services.storage import StorageError, get_storage

    out.mkdir(parents=True, exist_ok=True)
    db = SessionLocal()
    n = 0
    try:
        assets = db.scalars(select(MediaAsset).where(MediaAsset.kind == MediaKind.AUDIO,
                                                     MediaAsset.transcript_ja.is_not(None)))
        for a in assets:
            if (a.transcript_origin or "user") not in ("user", "verified") or len((a.transcript_ja or "").strip()) < 20:
                continue
            segs = [{"start": s.get("start"), "end": s.get("end"), "text": s.get("text_ja", "")}
                    for s in (a.transcript_segments or []) if s.get("start") is not None]
            ref = {"source": f"media:{a.transcript_origin or 'user'}", "text": a.transcript_ja, "segments": segs,
                   "duration": a.duration_seconds}
            n += _dump(out, f"m-{a.id}", a, ref, get_storage, StorageError)
        for t in db.scalars(select(Transcript)):
            segs = list(db.scalars(select(TranscriptSegment).where(TranscriptSegment.transcript_id == t.id)
                                   .order_by(TranscriptSegment.sequence_number)))
            edited = [s for s in segs if s.original_text]
            if not edited:
                continue
            a = db.get(MediaAsset, t.media_id)
            ref = {"source": "whisper-corrected", "edited_segments": len(edited), "total_segments": len(segs),
                   "segments": [{"start": s.start_time, "end": s.end_time, "text": s.text} for s in edited],
                   "duration": a.duration_seconds if a else None}
            n += _dump(out, f"t-{t.id}", a, ref, get_storage, StorageError) if a else 0
    finally:
        db.close()
    print(json.dumps({"exported": n, "dir": str(out)}))


def _dump(out, key, asset, ref, get_storage, StorageError) -> int:
    try:
        data = get_storage(asset.storage_backend).get(asset.storage_key)
    except StorageError:
        print(json.dumps({"skip": key, "reason": "file_missing"}))
        return 0
    (out / f"{key}.audio").write_bytes(data)
    (out / f"{key}.ref.json").write_text(json.dumps(ref, ensure_ascii=False))
    print(json.dumps({"pair": key, "source": ref["source"], "ref_chars": len(normalize(
        ref.get("text") or "".join(s["text"] for s in ref["segments"]))), "duration": ref.get("duration")}))
    return 1


# ---------------------------------------------------------------- run (container worker)
def _ref_text(ref: dict, limit: float | None) -> tuple[str, list[tuple[float, float]] | None]:
    """Teks rujukan, dibatasi ke `limit` detik bila ada timestamp. Untuk rujukan per segmen (koreksi manusia)
    kembalikan juga rentang waktunya agar hipotesis diambil dari rentang yang sama."""
    segs = ref.get("segments") or []
    if ref.get("source") == "whisper-corrected":
        segs = [s for s in segs if limit is None or s["end"] <= limit]
        return "\n".join(s["text"] for s in segs), [(s["start"], s["end"]) for s in segs]
    if limit is not None and segs:
        return "\n".join(s["text"] for s in segs if s["end"] is not None and s["end"] <= limit), None
    return ref.get("text") or "", None


def run(folder: Path, configs: list[str], max_seconds: float | None, threads: int, models_dir: str | None,
        limit: int | None = None) -> None:
    import numpy as np
    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio

    pairs = sorted(folder.glob("*.ref.json"))[:limit]
    loaded: dict[str, WhisperModel] = {}
    for cfg in configs:
        parts = cfg.split(":")
        model_name, beam = parts[0], int(parts[1]) if len(parts) > 1 else 5
        use_prompt, use_vad = "prompt" in parts, "novad" not in parts
        if model_name not in loaded:
            loaded.clear()
            t0 = time.time()
            loaded[model_name] = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads,
                                              download_root=models_dir)
            print(json.dumps({"loaded": model_name, "s": round(time.time() - t0, 1)}), flush=True)
        model = loaded[model_name]
        tot_err = tot_len = 0
        audio_s = proc_s = 0.0
        per = []
        for p in pairs:
            key = p.name[:-len(".ref.json")]
            ref = json.loads(p.read_text())
            audio = decode_audio(str(folder / f"{key}.audio"), sampling_rate=16000)
            if max_seconds:
                audio = audio[: int(max_seconds * 16000)]
            ref_text, spans = _ref_text(ref, max_seconds)
            if len(normalize(ref_text)) < 10:
                continue
            t0 = time.time()
            segs, _info = model.transcribe(
                audio, language="ja", task="transcribe", beam_size=beam, vad_filter=use_vad,
                vad_parameters={"min_silence_duration_ms": 500, "speech_pad_ms": 200},
                condition_on_previous_text=False, initial_prompt=JLPT_PROMPT if use_prompt else None,
                word_timestamps=bool(spans))
            segs = list(segs)
            proc_s += time.time() - t0
            audio_s += len(audio) / 16000
            if spans:  # ambil kata hipotesis yang jatuh di rentang segmen rujukan
                words = [w for s in segs for w in (s.words or [])]
                hyp = "\n".join("".join(w.word for w in words if a - 0.3 <= (w.start + w.end) / 2 <= b + 0.3)
                                for a, b in spans)
            else:
                hyp = "\n".join(s.text for s in segs)
            r, h = normalize(ref_text), normalize(hyp)
            e = edit_distance(r, h)
            tot_err += e
            tot_len += len(r)
            per.append({"pair": key, "source": ref.get("source"), "cer": round(e / max(1, len(r)), 4),
                        "ref_chars": len(r)})
        rss_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
        print(json.dumps({"config": cfg, "cer": round(tot_err / max(1, tot_len), 4), "chars": tot_len,
                          "audio_s": round(audio_s), "proc_s": round(proc_s), "rtf": round(proc_s / max(1, audio_s), 2),
                          "peak_rss_mb": round(rss_mb), "pairs": per}), flush=True)
    _ = np


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("export")
    e.add_argument("out", type=Path)
    r = sub.add_parser("run")
    r.add_argument("folder", type=Path)
    r.add_argument("--configs", nargs="+", default=["small:5", "medium:5"])
    r.add_argument("--max-seconds", type=float, default=None)
    r.add_argument("--threads", type=int, default=0)
    r.add_argument("--models-dir", default=None)
    r.add_argument("--limit", type=int, default=None, help="maks jumlah pasangan")
    a = ap.parse_args(argv)
    if a.cmd == "export":
        export(a.out)
    else:
        run(a.folder, a.configs, a.max_seconds, a.threads, a.models_dir, a.limit)


if __name__ == "__main__":
    sys.exit(main())
