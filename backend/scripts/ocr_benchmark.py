"""Benchmark akurasi OCR MANABI terhadap ground truth yang diverifikasi manusia.

Ground truth TIDAK disimpan di repo (repo publik, teks soal berhak cipta). Simpan di luar repo:
    <gt_dir>/pNN.txt   teks halaman NN persis seperti tercetak, urut baca, satu baris cetak per baris.
Konvensi GT: garis rumpang (____) tidak ditulis, ★ ditulis, kurung kosong ditulis "（）", garis bawah tidak ditandai
(garis bawah diukur terpisah lewat <gt_dir>/underlines.json bila ada: {"2": ["興奮", ...]}).

Metrik:
- CER = jarak Levenshtein / panjang GT, setelah normalisasi NFKC, semua spasi dibuang, dan tanda hubung di antara
  angka diseragamkan. Tidak ada normalisasi lain (kanji/kana salah tetap dihitung salah).
- Underline recall/precision per halaman (bila underlines.json ada).
- Kelengkapan soal (bila <gt_dir>/questions.json ada: {"4": {"24": 4, "25": 4}} = halaman -> nomor soal -> jumlah
  pilihan yang tercetak). Teks hasil OCR dilewatkan ke detektor soal (rule_extractor). Satu soal dihitung lengkap bila
  muncul sebagai record sendiri dengan jumlah pilihan yang sama dan tanpa teks soal lain yang bocor (nomor soal lain
  atau header 問題N di stem/pilihannya). Diukur juga pada teks GT itu sendiri, supaya kesalahan segmentasi terpisah
  dari kesalahan OCR.
- Detik per halaman.

Mode:
  baseline  = pipeline produksi lama (Tesseract jpn psm 6 + normalize_ocr_text), app.services.local_ocr.run_ocr
  pipeline  = pipeline hybrid baru (PP-OCRv6 + preprocessing + cross-check), app.services.ocr_pipeline

Contoh:
  python -m scripts.ocr_benchmark --pdf doc.pdf --gt /path/gt --mode baseline pipeline --models /models/ocr
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import unicodedata
from pathlib import Path

_DASH = re.compile(r"(?<=[0-9])[\u2010-\u2015\u2212\uff0d\u30fc\u4e00-](?=[0-9])")
_TAG = re.compile(r"</?u>")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", _TAG.sub("", s or ""))
    s = re.sub(r"\s+", "", s)
    return _DASH.sub("-", s)


def levenshtein(a: str, b: str) -> int:
    try:
        from rapidfuzz.distance import Levenshtein
        return Levenshtein.distance(a, b)
    except ImportError:  # pragma: no cover - fallback murni Python
        prev = list(range(len(b) + 1))
        for i, ca in enumerate(a, 1):
            cur = [i]
            for j, cb in enumerate(b, 1):
                cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
            prev = cur
        return prev[-1]


def cer(hyp: str, ref: str) -> tuple[float, int, int]:
    h, r = norm(hyp), norm(ref)
    d = levenshtein(h, r)
    return d / max(1, len(r)), d, len(r)


def errors(hyp: str, ref: str, limit: int = 40) -> list[str]:
    from difflib import SequenceMatcher
    h, r = norm(hyp), norm(ref)
    out = []
    for op, i1, i2, j1, j2 in SequenceMatcher(None, r, h, autojunk=False).get_opcodes():
        if op != "equal":
            out.append(f"{op}: '{r[i1:i2]}' -> '{h[j1:j2]}' (…{r[max(0, i1 - 6):i2 + 6]}…)")
    return out[:limit]


_BOUNDARY_TXT = re.compile(r"[\[［【〔]\s*\d{1,3}\s*[\]］】〕]|問題\s*\d+")


def question_completeness(text: str, page: int, expected: dict[str, int]) -> dict:
    """Bandingkan soal yang terdeteksi dari `text` dengan daftar nomor soal + jumlah pilihan yang diharapkan."""
    from app.services import rule_extractor as rx
    res = rx.extract(f"[[HALAMAN {page}]]\n{_TAG.sub('', text)}", page=page)
    got = {}
    for q in res.questions:
        got.setdefault(q.number, q)
    rows = []
    for num, n_opt in expected.items():
        q = got.get(num)
        if q is None:
            rows.append({"number": num, "ok": False, "reason": "missing"})
            continue
        leak = any(_BOUNDARY_TXT.search(x or "") for x in [q.stem_ja, *(q.options or [])])
        ok = len(q.options or []) == n_opt and not leak
        reason = None if ok else ("leak" if leak else f"options {len(q.options or [])}/{n_opt}")
        rows.append({"number": num, "ok": ok, "reason": reason})
    extra = sorted(set(got) - set(expected), key=lambda x: int(x) if x.isdigit() else 0)
    return {"expected": len(expected), "complete": sum(r["ok"] for r in rows), "extra": extra,
            "problems": [r for r in rows if not r["ok"]]}


def run_baseline(data: bytes, page: int, cmd: str) -> tuple[str, list[str]]:
    from app.services import local_ocr as lo
    st = lo.detect(cmd, "jpn+eng")
    res = lo.run_ocr(data, "application/pdf", page, cmd, st.languages or "jpn", 300)
    from app.services import underline as ul
    _, spans = ul.strip(res.text)
    return lo.normalize_ocr_text(res.text), [t for _, _, t in spans]


def run_pipeline(data: bytes, page: int, cfg, routes: dict) -> tuple[str, list[str], dict]:
    from app.services import ocr_pipeline as op
    r = op.process_page(data, "application/pdf", page, routes.get(page), cfg)
    return r.text, [u["text"] for u in r.underlines], r.detail()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pdf", required=True)
    ap.add_argument("--gt", required=True)
    ap.add_argument("--mode", nargs="+", default=["baseline", "pipeline"])
    ap.add_argument("--models", default=None)
    ap.add_argument("--tesseract", default="tesseract")
    ap.add_argument("--crosscheck", default="medium")
    ap.add_argument("--out", default=None)
    a = ap.parse_args(argv)
    data = Path(a.pdf).read_bytes()
    gt_dir = Path(a.gt)
    gts = {int(p.stem[1:]): p.read_text(encoding="utf-8") for p in sorted(gt_dir.glob("p*.txt"))}
    uls = json.loads((gt_dir / "underlines.json").read_text()) if (gt_dir / "underlines.json").exists() else {}
    qexp = json.loads((gt_dir / "questions.json").read_text()) if (gt_dir / "questions.json").exists() else {}
    report: dict = {"pdf": Path(a.pdf).name, "pages": sorted(gts), "modes": {}}
    if qexp:
        seg = {p: question_completeness(gts[int(p)], int(p), e) for p, e in qexp.items() if int(p) in gts}
        report["segmentation_on_gt"] = {"complete": sum(v["complete"] for v in seg.values()),
                                        "expected": sum(v["expected"] for v in seg.values()), "pages": seg}
    cfg = routes = None
    if "pipeline" in a.mode:
        from app.services import ocr_pipeline as op
        from app.services import page_router as pr
        cfg = op.PipelineConfig(model_dir=Path(a.models) if a.models else None, tesseract_cmd=a.tesseract,
                                crosscheck_size=None if a.crosscheck == "none" else a.crosscheck)
        routes = {r.page: r.to_dict() for r in pr.route_document(data)}
    for mode in a.mode:
        tot_d = tot_n = 0
        rows = []
        ul_tp = ul_fp = ul_fn = 0
        secs = 0.0
        q_ok = q_n = 0
        for page, ref in gts.items():
            t0 = time.monotonic()
            if mode == "baseline":
                hyp, found = run_baseline(data, page, a.tesseract)
                extra = {}
            else:
                hyp, found, extra = run_pipeline(data, page, cfg, routes)
            dt = time.monotonic() - t0
            secs += dt
            c, d, n = cer(hyp, ref)
            tot_d += d
            tot_n += n
            row = {"page": page, "cer": round(c, 5), "edits": d, "chars": n, "seconds": round(dt, 2),
                   "errors": errors(hyp, ref)}
            if str(page) in uls:
                want = [norm(x) for x in uls[str(page)]]
                got = [norm(x) for x in found]
                tp = sum(1 for w in want if w in got)
                ul_tp += tp
                ul_fn += len(want) - tp
                ul_fp += sum(1 for g in got if g not in want)
                row["underline"] = {"expected": uls[str(page)], "found": found}
            if str(page) in qexp:
                qc = question_completeness(hyp, page, qexp[str(page)])
                q_ok += qc["complete"]
                q_n += qc["expected"]
                row["questions"] = qc
            if extra:
                row["status"] = extra.get("status")
                row["conflicts"] = len(extra.get("conflicts") or [])
            rows.append(row)
            print(f"[{mode}] p{page:02d} CER {c * 100:.2f}% ({d}/{n}) {dt:.1f}s", file=sys.stderr, flush=True)
        summ = {"cer": round(tot_d / max(1, tot_n), 5), "edits": tot_d, "chars": tot_n,
                "seconds_per_page": round(secs / max(1, len(gts)), 2), "pages": rows}
        if uls:
            summ["underline"] = {"tp": ul_tp, "fp": ul_fp, "fn": ul_fn,
                                 "recall": round(ul_tp / max(1, ul_tp + ul_fn), 4),
                                 "precision": round(ul_tp / max(1, ul_tp + ul_fp), 4)}
        if q_n:
            summ["question_completeness"] = {"complete": q_ok, "expected": q_n, "rate": round(q_ok / q_n, 4)}
        report["modes"][mode] = summ
        print(f"[{mode}] TOTAL CER {summ['cer'] * 100:.2f}% ({tot_d}/{tot_n})", file=sys.stderr)
    out = json.dumps(report, ensure_ascii=False, indent=1)
    if a.out:
        Path(a.out).write_text(out, encoding="utf-8")
    else:
        print(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
