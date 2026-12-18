"""Pipeline OCR hybrid untuk halaman scan dan campuran di AI Worker VPS. Tanpa API AI berbayar, tanpa GPU.

Alur per halaman (dipanggil worker untuk setiap halaman manifest yang perlu OCR):

1. Render halaman dengan PyMuPDF (300 DPI). Halaman ``mixed``: hanya area gambar yang belum terwakili text layer
   yang di-OCR, text layer aslinya tetap dipakai.
2. Preprocessing OpenCV yang terjaga: deskew, koreksi rotasi, hilangkan noise, kontras, normalisasi resolusi.
   Transformasi hanya dipakai bila terdeteksi perlu DAN hasil OCR-nya lebih baik dari gambar asli (skor recognizer
   lebih tinggi). Jadi preprocessing tidak pernah diterapkan diam-diam bila justru merusak huruf Jepang.
3. OCR utama: PP-OCRv6 (PaddleOCR, ONNX) model Jepang. Posisi per baris dan per huruf disimpan.
4. Cross-check baris yang mencurigakan (skor rendah, huruf non-JIS seperti hanzi sederhana, nomor soal tidak
   berurutan, pilihan jawaban tidak lengkap): baris dibaca ulang oleh recognizer PP-OCRv6 medium dan Tesseract jpn.
   Dua dari tiga sepakat = dipakai dan dicatat. Tidak ada yang sepakat = teks utama dipertahankan, ketiga versi
   disimpan, baris ditandai Needs Review. Tidak ada pemilihan acak.
5. Garis bawah: geometri huruf + garis horizontal di bawahnya (modul underline). Hasilnya markup ``<u>…</u>``
   plus daftar span (teks, offset, bbox, metode, confidence).

Bila model PP-OCRv6 tidak tersedia, pipeline jatuh ke Tesseract (perilaku lama) dan mencatatnya di engine.
"""
from __future__ import annotations

import io
import logging
import re
import shlex
import subprocess
import threading
import time
import unicodedata
from dataclasses import asdict, dataclass, field
from difflib import SequenceMatcher
from pathlib import Path

log = logging.getLogger(__name__)

RENDER_DPI = 300
LOW_SCORE = 0.90            # baris dengan skor recognizer di bawah ini dicek silang
REVIEW_SCORE = 0.80         # rata-rata halaman di bawah ini = needs_review
MIN_CHAR_PX = 22            # tinggi baris minimum (px) sebelum gambar diperbesar
MAX_CROSSCHECK_LINES = 80   # batas biaya cross-check per halaman
CROSSCHECK_BUDGET_S = 90.0  # batas waktu cross-check per halaman (CPU VPS); sisa baris dicatat di peringatan


# ------------------------------------------------------------------ struktur hasil

@dataclass
class OcrLine:
    text: str
    bbox: list[float]                                  # x0, y0, x1, y1 (piksel gambar halaman atau point PDF)
    score: float
    chars: list[list[float]] = field(default_factory=list)  # bbox per huruf non-spasi bila tersedia
    source: str = "pp-ocrv6"
    alternatives: dict[str, str] = field(default_factory=dict)
    status: str = "ok"                                 # ok | agreed | corrected | conflict


@dataclass
class PageOcr:
    page: int
    route: str
    status: str                       # extracted | needs_review | blank_or_noncontent | failed
    text: str                         # teks urut baca dengan markup <u>…</u>
    confidence: float | None
    engine: str
    lines: list[dict] = field(default_factory=list)
    conflicts: list[dict] = field(default_factory=list)
    underlines: list[dict] = field(default_factory=list)
    underline_ambiguous: bool = False
    preprocessing: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    seconds: float = 0.0
    chars: int = 0

    def detail(self, max_lines: int = 400) -> dict:
        """Ringkasan yang dikirim ke backend dan disimpan di unit job (JSONB). Ukuran dibatasi."""
        d = asdict(self)
        d.pop("text", None)
        d["lines"] = d["lines"][:max_lines]
        d["conflicts"] = d["conflicts"][:100]
        d["underlines"] = d["underlines"][:100]
        return d


# ------------------------------------------------------------------ util teks

def norm(s: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", s or ""))


def non_jis(text: str) -> list[str]:
    """Huruf yang tidak ada di himpunan karakter Jepang (JIS X 0213), mis. hanzi sederhana 压/门 yang kadang
    keluar dari model multibahasa. Tanda baca/ASCII diabaikan."""
    bad = []
    for c in text:
        if ord(c) < 0x3000 or c.isspace():
            continue
        try:
            c.encode("euc_jis_2004")
        except UnicodeEncodeError:
            bad.append(c)
    return bad


_KATA = "\u30a1-\u30fa\u30fc"
_KANJI = "\u3400-\u9fff"
_DASHES = "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\uff0d\u30fc\u4e00-"
_FIX_CHOON = re.compile(rf"(?<=[{_KATA}])\u4e00(?![{_KANJI}])")          # メ一ル -> メール
_FIX_ICHI = re.compile(rf"(?<![{_KATA}0-9０-９])\u30fc(?=[{_KANJI}])")     # 、ー見 -> 、一見
_FIX_DIGIT_DASH = re.compile(rf"(?<=[0-9０-９])[{_DASHES}](?=[0-9０-９])")  # 091—568 / 5一6 -> 091－568
_SMALL = str.maketrans("ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ", "あいうえおつやゆよわアイウエオツヤユヨワカケ")
# Kesalahan OCR yang umum: kana kecil terbaca besar (きょ -> きよ, ファ -> フア, った -> つた). Hanya bentuk besar
# yang memicu cross-check supaya biaya tetap wajar di CPU.
_KANA_SIZE_RISK = re.compile(r"[きぎしじちぢにひびぴみりキギシジチヂニヒビピミリ][やゆよヤユヨ]"
                             r"|[フヴテデ][アイエオ]|^[アイエオ]|[つツ][かきくけこさしすせそたちつてとぱぴぷぺぽカキクケコサシスセソタチツテトパピプペポ]")


_PAIRS = ("[]", "［］", "()", "（）", "「」", "『』", "【】", "<>", "＜＞")


def unbalanced(text: str) -> bool:
    """Kurung tidak berpasangan dalam satu baris ("41]から45]"): tanda OCR menjatuhkan simbol kecil."""
    return any(text.count(a) != text.count(b) for a, b in _PAIRS)


def jp_fixups(text: str) -> tuple[str, list[str]]:
    """Koreksi deterministik yang aman untuk teks Jepang hasil OCR (dicatat sebagai provenance):
    - 一 (kanji satu) setelah katakana dan tidak diikuti kanji = ー (tanda panjang): メ一ル -> メール;
    - ー setelah bukan-katakana dan diikuti kanji = 一: 、ー見 -> 、一見;
    - tanda hubung di antara angka diseragamkan menjadi －: 091—568—1153, 5一6 -> 091－568－1153, 5－6."""
    applied = []
    for rx, rep, name in ((_FIX_CHOON, "\u30fc", "一->ー"), (_FIX_ICHI, "\u4e00", "ー->一"),
                          (_FIX_DIGIT_DASH, "\uff0d", "dash->－")):
        new = rx.sub(rep, text)
        if new != text:
            applied.append(name)
            text = new
    return text, applied


def kana_size_only(a: str, b: str) -> bool:
    """True bila a dan b hanya berbeda pada ukuran kana (ょ/よ, ァ/ア, っ/つ)."""
    return a != b and len(a) == len(b) and a.translate(_SMALL) == b.translate(_SMALL)


# ------------------------------------------------------------------ engine PP-OCRv6 (RapidOCR ONNX)

class PaddleEngine:
    """PP-OCRv6 via RapidOCR + onnxruntime CPU. Satu instance per proses (lihat get_engine)."""

    def __init__(self, model_dir: Path | None = None, size: str = "small", threads: int = 0,
                 download: bool = True):
        from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR

        from app.services import ocr_models as om
        paths = om.ensure_set(size, model_dir, download)
        mt = ModelType.SMALL if size == "small" else ModelType.MEDIUM
        params = {
            "Global.log_level": "error",
            "Global.use_cls": False,
            "Det.ocr_version": OCRVersion.PPOCRV6, "Det.lang_type": "japan", "Det.model_type": mt,
            "Det.model_path": str(paths[om.SETS[size][0]]),
            "Rec.ocr_version": OCRVersion.PPOCRV6, "Rec.lang_type": LangRec.JAPAN, "Rec.model_type": mt,
            "Rec.model_path": str(paths[om.SETS[size][1]]),
        }
        if threads > 0:
            params["EngineConfig.onnxruntime.intra_op_num_threads"] = threads
            params["EngineConfig.onnxruntime.inter_op_num_threads"] = 1
        self.size = size
        self.name = f"pp-ocrv6-{size}"
        self._ocr = RapidOCR(params=params)
        self._lock = threading.Lock()

    def page(self, img) -> list[OcrLine]:
        """Deteksi + recognisi satu gambar BGR/grayscale (numpy). Baris dengan bbox dan bbox per huruf."""
        with self._lock:
            # flag use_* selalu eksplisit: RapidOCR menyimpan argumen panggilan sebelumnya (recognize() tanpa deteksi)
            r = self._ocr(img, use_det=True, use_cls=False, use_rec=True, return_word_box=True)
        if not r or r.txts is None:
            return []
        words = getattr(r, "word_results", None) or [None] * len(r.txts)
        out = []
        for box, txt, score, w in zip(r.boxes, r.txts, r.scores, words):
            xs, ys = [p[0] for p in box], [p[1] for p in box]
            chars = []
            if w:
                for item in w:
                    t, wb = item[0], item[2]
                    if len(t.strip()) == 1:
                        bx, by = [p[0] for p in wb], [p[1] for p in wb]
                        chars.append([float(min(bx)), float(min(by)), float(max(bx)), float(max(by))])
                    else:
                        chars = []
                        break
            out.append(OcrLine(text=txt, bbox=[float(min(xs)), float(min(ys)), float(max(xs)), float(max(ys))],
                               score=float(score), chars=chars, source=self.name))
        return out

    def recognize(self, crop) -> tuple[str, float]:
        """Recognisi saja (tanpa deteksi) pada potongan satu baris."""
        with self._lock:
            r = self._ocr(crop, use_det=False, use_cls=False, use_rec=True)
        if not r or not r.txts:
            return "", 0.0
        return "".join(r.txts), float(sum(r.scores) / len(r.scores))


_engines: dict[str, PaddleEngine | None] = {}
_engine_errors: dict[str, str] = {}
_engines_lock = threading.Lock()


def get_engine(size: str = "small", model_dir: Path | None = None, threads: int = 0,
               download: bool = True) -> PaddleEngine | None:
    """Engine PP-OCRv6 yang dimuat sekali per proses. None bila model/library tidak tersedia (alasan dicatat)."""
    key = f"{size}:{model_dir}"
    with _engines_lock:
        if key not in _engines:
            try:
                _engines[key] = PaddleEngine(model_dir, size, threads, download)
            except Exception as e:  # noqa: BLE001 - fallback ke Tesseract, alasan disimpan
                log.warning("PP-OCRv6 %s tidak tersedia: %s", size, e)
                _engines[key] = None
                _engine_errors[key] = f"{type(e).__name__}: {e}"[:300]
        return _engines[key]


def release_engines() -> None:
    """Lepaskan model OCR dari memori (dipanggil worker setelah satu dokumen selesai supaya RAM tersedia untuk
    Whisper di container yang sama). Model dimuat lagi sekali di dokumen berikutnya, bukan per halaman."""
    import gc
    with _engines_lock:
        _engines.clear()
        _engine_errors.clear()
    gc.collect()


def engine_error(size: str = "small", model_dir: Path | None = None) -> str | None:
    return _engine_errors.get(f"{size}:{model_dir}")


# ------------------------------------------------------------------ Tesseract (pembanding / fallback)

def tesseract_line(crop, cmd: str = "tesseract", lang: str = "jpn", timeout: int = 30) -> str:
    """Tesseract mode satu baris (psm 7) untuk cross-check."""
    import cv2
    ok, png = cv2.imencode(".png", crop)
    if not ok:
        return ""
    try:
        res = subprocess.run(shlex.split(cmd) + ["stdin", "stdout", "-l", lang, "--psm", "7"],
                             input=png.tobytes(), capture_output=True, timeout=timeout, check=False)
    except (FileNotFoundError, PermissionError, subprocess.TimeoutExpired):
        return ""
    return res.stdout.decode("utf-8", "replace").strip()


# ------------------------------------------------------------------ preprocessing OpenCV

def to_gray(img):
    import cv2
    return img if img.ndim == 2 else cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)


def estimate_skew(gray, max_angle: float = 5.0, step: float = 0.1) -> float:
    """Sudut kemiringan teks (derajat) dengan profil proyeksi baris pada gambar yang diperkecil."""
    import cv2
    import numpy as np
    h, w = gray.shape[:2]
    scale = 1000 / max(h, w)
    small = cv2.resize(gray, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)
    _, bw = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    if bw.mean() < 1.0:
        return 0.0
    center = (bw.shape[1] / 2, bw.shape[0] / 2)

    def score(a: float) -> float:
        m = cv2.getRotationMatrix2D(center, a, 1.0)
        r = cv2.warpAffine(bw, m, (bw.shape[1], bw.shape[0]), flags=cv2.INTER_NEAREST)
        prof = r.sum(axis=1, dtype=np.float64)
        return float(np.var(prof))

    best, best_s = 0.0, score(0.0)
    a = -max_angle
    coarse = []
    while a <= max_angle + 1e-9:
        coarse.append((score(a), a))
        a += 0.5
    s, c = max(coarse)
    if s > best_s:
        best, best_s = c, s
    a = best - 0.5
    while a <= best + 0.5 + 1e-9:
        s = score(a)
        if s > best_s * 1.0001:
            best, best_s = a, s
        a += step
    return round(best, 2)


def rotate(img, angle: float):
    import cv2
    h, w = img.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
    return cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def noise_level(gray) -> float:
    """Proporsi komponen sangat kecil (bintik) terhadap seluruh komponen gelap."""
    import cv2
    _, bw = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    n, _, stats, _ = cv2.connectedComponentsWithStats(bw, connectivity=8)
    if n <= 1:
        return 0.0
    areas = stats[1:, cv2.CC_STAT_AREA]
    return float((areas <= 2).sum()) / len(areas)


def contrast_range(gray) -> float:
    import numpy as np
    lo, hi = np.percentile(gray, [2, 98])
    return float(hi - lo)


def candidate_variants(gray) -> list[tuple[str, object]]:
    """Variasi preprocessing yang layak dicoba, sesuai kondisi gambar. Gambar asli selalu jadi pembanding."""
    import cv2
    out = []
    cur, steps = gray, []
    angle = estimate_skew(gray)
    if abs(angle) >= 0.3:
        cur = rotate(cur, angle)
        steps.append(f"deskew({angle:+.2f})")
    if noise_level(cur) > 0.35:
        cur = cv2.medianBlur(cur, 3)
        steps.append("denoise(median3)")
    if contrast_range(cur) < 110:
        cur = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(cur)
        steps.append("contrast(clahe)")
    if steps:
        out.append(("+".join(steps), cur))
    return out


def adaptive_threshold(gray):
    import cv2
    return cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 15)


def _quality(lines: list[OcrLine]) -> float:
    return sum(ln.score * len(norm(ln.text)) for ln in lines)


# ------------------------------------------------------------------ struktur soal (pemicu cross-check)

_QNUM = re.compile(r"^[\[［【(（]?(\d{1,2})[\]］】)）]")
_CHOICE = re.compile(r"(?<![0-9])([1-4])[\.．、](?![0-9])")


def structure_flags(lines: list[OcrLine]) -> tuple[set[int], list[str]]:
    """Indeks baris yang perlu dicek silang karena struktur soal janggal + daftar peringatan."""
    flagged: set[int] = set()
    warns: list[str] = []
    nums = [(i, int(m.group(1))) for i, ln in enumerate(lines) if (m := _QNUM.match(norm(ln.text)))]
    for (i, a), (j, b) in zip(nums, nums[1:]):
        if b != a + 1 and not (b == 1):
            flagged.update({i, j})
            warns.append(f"nomor soal tidak berurutan: {a} lalu {b}")
    # pilihan jawaban: kumpulkan baris pilihan berturut-turut, cek 1..4 lengkap
    group: list[int] = []
    seen: list[int] = []

    def close():
        if group and sorted(set(seen)) != [1, 2, 3, 4] and len(seen) >= 2:
            flagged.update(group)
            warns.append(f"pilihan jawaban tidak lengkap/berulang: {seen}")
    for i, ln in enumerate(lines):
        t = norm(ln.text)
        ch = [int(x) for x in _CHOICE.findall(t)] if re.match(r"^[1-4][\.．、]", t) else []
        if ch:
            group.append(i)
            seen.extend(ch)
        else:
            close()
            group, seen = [], []
    close()
    return flagged, warns


# ------------------------------------------------------------------ cross-check

def _crop(img, bbox: list[float], pad: int = 4):
    h, w = img.shape[:2]
    x0, y0, x1, y1 = (int(round(v)) for v in bbox)
    return img[max(0, y0 - pad):min(h, y1 + pad), max(0, x0 - pad):min(w, x1 + pad)]


def _diff(a: str, b: str) -> list[list]:
    sm = SequenceMatcher(None, a, b, autojunk=False)
    return [[op, a[i1:i2], b[j1:j2]] for op, i1, i2, j1, j2 in sm.get_opcodes() if op != "equal"]


def crosscheck(img, lines: list[OcrLine], idx: set[int], second: PaddleEngine | None,
               tess_cmd: str | None, tess_lang: str) -> list[dict]:
    """Baca ulang baris terpilih dengan engine pembanding. Mengubah lines di tempat, mengembalikan daftar konflik."""
    conflicts = []
    t0 = time.monotonic()
    # prioritas: huruf non-JIS dan skor terendah dulu
    order = sorted(idx, key=lambda k: (not non_jis(lines[k].text), lines[k].score))[:MAX_CROSSCHECK_LINES]
    for i in order:
        if time.monotonic() - t0 > CROSSCHECK_BUDGET_S:
            conflicts.append({"line": i, "bbox": [round(v, 1) for v in lines[i].bbox], "primary": lines[i].text,
                              "alternatives": {}, "chosen": None, "resolution": "skipped_budget", "diff": []})
            continue
        ln = lines[i]
        crop = _crop(img, ln.bbox)
        if crop.size == 0:
            continue
        alts: dict[str, str] = {}
        if second is not None:
            t2, _ = second.recognize(crop)
            alts[second.name] = t2
        if tess_cmd:
            alts["tesseract"] = tesseract_line(crop, tess_cmd, tess_lang)
        ln.alternatives = alts
        p = norm(ln.text)
        votes = [norm(v) for v in alts.values() if norm(v)]
        if not votes:
            continue
        # beda hanya ukuran kana (きよう/きょう, アン/ァン): recognizer medium pada crop baris paling teliti untuk kana
        # kecil (Tesseract dan model small sering sama-sama salah di sini), jadi diputuskan sebelum voting
        if second is not None and kana_size_only(p, norm(alts.get(second.name, ""))):
            chosen = alts[second.name]
            conflicts.append({"line": i, "bbox": [round(v, 1) for v in ln.bbox], "primary": ln.text,
                              "alternatives": alts, "chosen": chosen, "resolution": "kana_size_by:" + second.name,
                              "diff": _diff(p, norm(chosen))})
            ln.text, ln.status = chosen, "corrected"
            continue
        if any(v == p for v in votes):
            ln.status = "agreed"
            continue
        # utama menjatuhkan kurung ("41]から45]"): pakai pembanding yang kurungnya seimbang dan selebihnya identik
        if unbalanced(ln.text):
            strip_b = str.maketrans("", "", "[]［］()（）「」『』【】<>＜＞")
            nb = len(p) - len(p.translate(strip_b))
            fixed = next(((n, v) for n, v in alts.items() if norm(v) and not unbalanced(v)
                          and len(norm(v)) - len(norm(v).translate(strip_b)) > nb
                          and norm(v).translate(strip_b) == p.translate(strip_b)), None)
            if fixed:
                conflicts.append({"line": i, "bbox": [round(v, 1) for v in ln.bbox], "primary": ln.text,
                                  "alternatives": alts, "chosen": fixed[1],
                                  "resolution": "brackets_by:" + fixed[0], "diff": _diff(p, norm(fixed[1]))})
                ln.text, ln.status, ln.chars = fixed[1], "corrected", []
                continue
        # dua pembanding sepakat dan berbeda dari utama -> mayoritas 2 dari 3
        if len(votes) >= 2 and votes[0] == votes[1] and not non_jis(votes[0]):
            chosen = next(v for v in alts.values() if norm(v) == votes[0])
            conflicts.append({"line": i, "bbox": [round(v, 1) for v in ln.bbox], "primary": ln.text,
                              "alternatives": alts, "chosen": chosen, "resolution": "majority",
                              "diff": _diff(p, votes[0])})
            ln.text, ln.status, ln.chars = chosen, "corrected", []
            continue
        # satu pembanding membetulkan huruf non-JIS dan selebihnya sama persis
        if non_jis(ln.text):
            for name, v in alts.items():
                nv = norm(v)
                if nv and not non_jis(v) and len(nv) == len(p) and \
                        sum(1 for a, b in zip(p, nv) if a != b) == len(non_jis(ln.text)):
                    conflicts.append({"line": i, "bbox": [round(x, 1) for x in ln.bbox], "primary": ln.text,
                                      "alternatives": alts, "chosen": v, "resolution": f"non_jis_fixed_by:{name}",
                                      "diff": _diff(p, nv)})
                    ln.text, ln.status = v, "corrected"
                    break
            else:
                ln.status = "conflict"
        else:
            ln.status = "conflict"
        if ln.status == "conflict":
            conflicts.append({"line": i, "bbox": [round(v, 1) for v in ln.bbox], "primary": ln.text,
                              "alternatives": alts, "chosen": None, "resolution": "needs_review",
                              "diff": _diff(p, votes[0])})
    return conflicts


# ------------------------------------------------------------------ urutan baca

def reading_rows(lines: list[OcrLine]) -> list[list[int]]:
    """Kelompokkan baris yang sejajar (mis. pilihan 1-4 dalam satu baris) lalu urutkan atas-bawah, kiri-kanan."""
    order = sorted(range(len(lines)), key=lambda i: (lines[i].bbox[1] + lines[i].bbox[3]) / 2)
    rows: list[list[int]] = []
    for i in order:
        b = lines[i].bbox
        cy, h = (b[1] + b[3]) / 2, max(1.0, b[3] - b[1])
        if rows:
            rb = lines[rows[-1][0]].bbox
            rcy, rh = (rb[1] + rb[3]) / 2, max(1.0, rb[3] - rb[1])
            if abs(cy - rcy) < 0.5 * min(h, rh):
                rows[-1].append(i)
                continue
        rows.append([i])
    for r in rows:
        r.sort(key=lambda i: lines[i].bbox[0])
    return rows


# ------------------------------------------------------------------ garis bawah

def underline_lines(gray, lines: list[OcrLine]) -> tuple[list[str], list[list[bool]], bool]:
    """Per baris: flag garis bawah per huruf (hanya bila bbox per huruf tersedia). Tidak pernah menebak."""
    from PIL import Image

    from app.services import underline as ul
    img = Image.fromarray(gray)
    flags_all, ambiguous = [], False
    for ln in lines:
        chars = [c for c in ln.text if c.strip()]
        if not ln.chars or len(ln.chars) != len(chars):
            # bbox per huruf tidak ada (baris dibetulkan cross-check): bagi rata lebar baris
            x0, y0, x1, y1 = ln.bbox
            n = max(1, len(chars))
            step = (x1 - x0) / n
            boxes = [ul.Box(x0 + step * (k + 0.5), (y0 + y1) / 2, y1 - y0, step) for k in range(n)]
        else:
            boxes = [ul.Box((c[0] + c[2]) / 2, (c[1] + c[3]) / 2, max(c[3] - c[1], 1.0), max(c[2] - c[0], 1.0))
                     for c in ln.chars]
        try:
            marks = ul.detect_line(img, boxes) if chars else ul.LineMarks([])
        except Exception:  # noqa: BLE001
            marks = ul.LineMarks([False] * len(chars), ambiguous=True)
        ambiguous = ambiguous or marks.ambiguous
        flags_all.append(list(marks.flags))
    return [ln.text for ln in lines], flags_all, ambiguous


VERTICAL_RATIO = 2.0   # tinggi/lebar bbox: baris tegak (縦書き)


def merge_vertical(lines: list[OcrLine], flags: list[list[bool]]) -> tuple[list[OcrLine], list[list[bool]], int]:
    """Gabungkan blok teks tegak (縦書き) menjadi satu baris berurutan baca: kolom kanan ke kiri, tiap kolom atas ke
    bawah. Deteksi memecah kolom menjadi potongan (mis. huruf terakhir kolom terdeteksi sendiri), jadi semua potongan
    di dalam area blok dikelompokkan per kolom menurut posisi x. Garis bawah blok tegak tidak ditebak (flag kosong).
    Mengembalikan (baris, flag, jumlah blok tegak)."""
    flags = list(flags) + [[] for _ in range(len(lines) - len(flags))]
    tall = [i for i, ln in enumerate(lines)
            if len(norm(ln.text)) >= 2 and (ln.bbox[3] - ln.bbox[1]) >= VERTICAL_RATIO * max(1.0, ln.bbox[2] - ln.bbox[0])]
    if len(tall) < 3:
        return lines, flags, 0
    widths = sorted(lines[i].bbox[2] - lines[i].bbox[0] for i in tall)
    cw = widths[len(widths) // 2]
    # blok = kumpulan kolom tegak yang bersebelahan (jarak antarkolom < 3 lebar kolom) dan bertumpuk secara vertikal
    tall.sort(key=lambda i: lines[i].bbox[0])
    blocks: list[list[int]] = [[tall[0]]]
    for i in tall[1:]:
        prev = lines[blocks[-1][-1]].bbox
        b = lines[i].bbox
        if b[0] - prev[2] < 3 * cw and min(b[3], prev[3]) - max(b[1], prev[1]) > 0:
            blocks[-1].append(i)
        else:
            blocks.append([i])
    used: set[int] = set()
    merged: list[tuple[OcrLine, list[bool]]] = []
    n_blocks = 0
    for blk in blocks:
        if len(blk) < 3:
            continue
        x0 = min(lines[i].bbox[0] for i in blk) - cw * 1.2
        x1 = max(lines[i].bbox[2] for i in blk) + cw * 1.2
        y0 = min(lines[i].bbox[1] for i in blk) - cw * 0.5
        y1 = max(lines[i].bbox[3] for i in blk) + cw * 0.5
        members = [i for i, ln in enumerate(lines) if i not in used
                   and x0 <= (ln.bbox[0] + ln.bbox[2]) / 2 <= x1 and y0 <= (ln.bbox[1] + ln.bbox[3]) / 2 <= y1
                   and (ln.bbox[2] - ln.bbox[0]) <= 2.5 * cw]
        cols: list[list[int]] = []
        for i in sorted(members, key=lambda i: -(lines[i].bbox[0] + lines[i].bbox[2]) / 2):
            cx = (lines[i].bbox[0] + lines[i].bbox[2]) / 2
            for col in cols:
                ccx = sum((lines[j].bbox[0] + lines[j].bbox[2]) / 2 for j in col) / len(col)
                if abs(cx - ccx) <= 0.6 * cw:
                    col.append(i)
                    break
            else:
                cols.append([i])
        order = [i for col in cols for i in sorted(col, key=lambda i: lines[i].bbox[1])]
        if not order:
            continue
        text = "".join(norm(lines[i].text) for i in order)
        ok_chars = all(len(lines[i].chars) == len(norm(lines[i].text)) for i in order)
        bb = [min(lines[i].bbox[0] for i in order), min(lines[i].bbox[1] for i in order),
              max(lines[i].bbox[2] for i in order), max(lines[i].bbox[3] for i in order)]
        statuses = [lines[i].status for i in order]
        status = "conflict" if "conflict" in statuses else ("corrected" if "corrected" in statuses else "ok")
        line = OcrLine(text=text, bbox=bb, score=min(lines[i].score for i in order),
                       chars=[c for i in order for c in lines[i].chars] if ok_chars else [],
                       source=lines[order[0]].source, status=status,
                       alternatives={"vertical_columns": len(cols)})
        merged.append((line, [False] * len(text)))
        used |= set(order)
        n_blocks += 1
    if not n_blocks:
        return lines, flags, 0
    rest = [i for i in range(len(lines)) if i not in used]
    return [lines[i] for i in rest] + [m[0] for m in merged], [flags[i] for i in rest] + [m[1] for m in merged], n_blocks


def _runs(mask, gap: int) -> list[list[int]]:
    """Rentang indeks True yang berurutan; celah <= gap dianggap menyambung."""
    import numpy as np
    idx = np.where(mask)[0]
    if not len(idx):
        return []
    out = [[int(idx[0]), int(idx[0])]]
    for v in idx[1:]:
        if v - out[-1][1] > gap + 1:
            out.append([int(v), int(v)])
        else:
            out[-1][1] = int(v)
    return out


def reread_vertical(gray, bbox: list[float], eng: PaddleEngine) -> str | None:
    """Baca ulang satu blok 縦書き. Model recognisi PP-OCRv6 dilatih untuk baris mendatar, jadi kolom tegak dipotong
    per huruf (proyeksi tinta) lalu huruf-hurufnya disusun mendatar dan dibaca sebagai satu baris per kolom.
    Glyph yang di 縦書き diputar (ー, kurung) diputar balik; 、。 dan kana kecil dipindah ke posisi mendatarnya.
    Mengembalikan teks kolom kanan ke kiri, atau None bila struktur kolom tidak jelas."""
    import numpy as np
    x0, y0, x1, y1 = (round(v) for v in bbox)
    hgt, wid = gray.shape[:2]
    x0, y0, x1, y1 = max(0, x0 - 4), max(0, y0 - 6), min(wid, x1 + 4), min(hgt, y1 + 6)
    blk = gray[y0:y1, x0:x1] < 128
    if blk.size == 0:
        return None
    blk[blk.sum(1) > blk.shape[1] * 0.5, :] = False   # garis bingkai mendatar
    blk[:, blk.sum(0) > blk.shape[0] * 0.9] = False   # garis bingkai tegak
    runs = _runs(blk.any(0), 7)
    if len(runs) < 2:
        return None
    w_col = int(np.median([b - a for a, b in runs])) + 1
    if w_col < 8:
        return None
    cols: list[list[int]] = []
    for a, b in runs:   # tanda baca yang menjorok ke kanan ikut kolomnya
        if cols and a - cols[-1][1] < w_col * 0.35:
            cols[-1][1] = b
        else:
            cols.append([a, b])
    size = w_col + 12
    texts = []
    for a, b in sorted(cols, key=lambda c: -c[0]):
        cx = (a + b) // 2
        strip = blk[:, max(0, cx - w_col // 2 - 4): cx + w_col // 2 + 5]
        cells: list[list[int]] = []
        for ra, rb in _runs(strip.any(1), 0):
            if cells and rb - cells[-1][0] <= w_col * 1.05 and ra - cells[-1][1] < w_col * 0.3:
                cells[-1][1] = rb
            else:
                cells.append([ra, rb])
        if not cells:
            continue
        canvas = np.full((size, size * len(cells) + 20), 255, np.uint8)
        for k, (ra, rb) in enumerate(cells):
            sub = strip[ra:rb + 1]
            xi = np.where(sub.any(0))[0]
            sub = sub[:, xi[0]:xi[-1] + 1]
            h, w = sub.shape
            if (h > 2.6 * w or w > 2.6 * h) and max(h, w) > w_col * 0.45:
                sub = np.rot90(sub, 1)          # ー / kurung tegak -> bentuk mendatar
                h, w = sub.shape
            h, w = min(h, size), min(w, size)
            sub = sub[:h, :w]
            ox, oy = 10 + k * size + (size - w) // 2, (size - h) // 2
            if h < w_col * 0.42 and w < w_col * 0.42:       # 、。 -> kiri bawah
                ox, oy = 10 + k * size + 6, size - h - 6
            elif h < w_col * 0.6 and w < w_col * 0.6:       # kana kecil -> bawah
                oy = size - h - 6
            canvas[oy:oy + h, ox:ox + w] = np.where(sub, 0, canvas[oy:oy + h, ox:ox + w])
        t, _ = eng.recognize(np.stack([canvas] * 3, -1))
        texts.append(t)
    out = norm("".join(texts))
    return out or None


def compose(lines: list[OcrLine], flags: list[list[bool]], page: int, method: str,
            to_points: float) -> tuple[str, list[dict]]:
    """Teks halaman berurutan baca dengan <u>…</u> + daftar span garis bawah. Offset span (char_start/char_end)
    dihitung pada teks tanpa markup. bbox span dalam point PDF (to_points = faktor piksel -> point)."""
    from app.services import underline as ul
    out_lines: list[str] = []
    spans: list[dict] = []
    pos = 0  # offset awal baris saat ini pada teks tanpa markup
    for row in reading_rows(lines):
        plain_parts, tagged_parts = [], []
        for i in row:
            ln = lines[i]
            chars = list(ln.text)
            fl = iter(flags[i] if i < len(flags) else [])
            per = [next(fl, False) if c.strip() else False for c in chars]
            # spasi di dalam run ikut ditandai, spasi di ujung tidak
            for k, c in enumerate(chars):
                if not c.strip() and 0 < k < len(chars) - 1 and per[k - 1] and per[k + 1]:
                    per[k] = True
            # ★/rumpang yang berdiri di atas garis adalah tempat jawaban, bukan kata bergaris bawah
            for k, c in enumerate(chars):
                if c in "★☆＿_":
                    per[k] = False
            nz = [k for k, c in enumerate(chars) if c.strip()]
            base = pos + sum(len(p) for p in plain_parts) + len(plain_parts)  # spasi pemisah antarbagian
            k = 0
            while k < len(chars):
                if not per[k]:
                    k += 1
                    continue
                s = k
                while k < len(chars) and per[k]:
                    k += 1
                cb = [ln.chars[nz.index(j)] for j in range(s, k) if j in nz] \
                    if ln.chars and len(ln.chars) == len(nz) else []
                bb = [min(b[0] for b in cb), min(b[1] for b in cb), max(b[2] for b in cb), max(b[3] for b in cb)] \
                    if cb else ln.bbox
                f = to_points if ln.source != "text_layer" else 1.0
                spans.append({"text": "".join(chars[s:k]), "page": page, "line": i,
                              "char_start": base + s, "char_end": base + k,
                              "bbox": [round(v * f, 1) for v in bb], "method": method,
                              # bbox huruf asli dari engine = lebih pasti daripada bbox hasil bagi rata
                              "confidence": round(min(0.99, ln.score), 3) if cb else round(0.8 * ln.score, 3)})
            plain_parts.append("".join(chars))
            tagged_parts.append(ul.wrap(chars, per))
        line_plain = " ".join(plain_parts)
        out_lines.append(" ".join(tagged_parts))
        pos += len(line_plain) + 1
    return "\n".join(out_lines), spans


# ------------------------------------------------------------------ halaman

@dataclass
class PipelineConfig:
    model_dir: Path | None = None
    size: str = "small"
    crosscheck_size: str | None = "medium"   # None = tanpa recognizer kedua
    tesseract_cmd: str | None = "tesseract"
    tesseract_lang: str = "jpn"
    threads: int = 0
    download: bool = True
    dpi: int = RENDER_DPI


def render_page(data: bytes, page_no: int, dpi: int = RENDER_DPI, clip: list[float] | None = None):
    """Render halaman (atau area clip, point PDF) ke numpy grayscale. Mengembalikan (gambar, skala px/point)."""
    import numpy as np
    import pymupdf
    with pymupdf.open(stream=data, filetype="pdf") as doc:
        page = doc[page_no - 1]
        zoom = dpi / 72
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csGRAY,
                              clip=pymupdf.Rect(*clip) if clip else None, alpha=False)
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width).copy()
    return arr, zoom


def load_image(data: bytes):
    import numpy as np
    from PIL import Image, ImageOps
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("L")
    if img.width < 1600:
        s = 1600 / img.width
        img = img.resize((1600, int(img.height * s)), Image.LANCZOS)
    return np.array(img)


def recover_uncovered(gray, lines: list[OcrLine], eng: PaddleEngine, max_regions: int = 30) -> list[OcrLine]:
    """Cari blok tinta yang tidak tertutup bbox baris hasil deteksi lalu baca dengan recognizer.
    Garis horizontal panjang (garis bawah/rumpang/bingkai) dibuang dulu supaya tidak dianggap teks."""
    import cv2
    import numpy as np
    if not lines:
        return []
    hs = sorted(ln.bbox[3] - ln.bbox[1] for ln in lines)
    lh = max(8.0, hs[len(hs) // 2])
    _, bw = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    horiz = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (int(lh * 1.5), 1)))
    vert = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, int(lh * 2.5))))
    ink = cv2.subtract(cv2.subtract(bw, horiz), vert)
    mask = np.zeros_like(ink)
    for ln in lines:
        x0, y0, x1, y1 = (int(v) for v in ln.bbox)
        pad = int(lh * 0.15)
        mask[max(0, y0 - pad):y1 + pad, max(0, x0 - pad):x1 + pad] = 255
    rest = cv2.bitwise_and(ink, cv2.bitwise_not(mask))
    rest = cv2.morphologyEx(rest, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    merged = cv2.dilate(rest, cv2.getStructuringElement(cv2.MORPH_RECT, (int(lh * 0.6), int(lh * 0.3))))
    n, _, stats, _ = cv2.connectedComponentsWithStats(merged, connectivity=8)
    out: list[OcrLine] = []
    cand = sorted((stats[k] for k in range(1, n)), key=lambda st: -st[cv2.CC_STAT_AREA])
    for st in cand[:max_regions]:
        x, y, w, h = (int(st[cv2.CC_STAT_LEFT]), int(st[cv2.CC_STAT_TOP]), int(st[cv2.CC_STAT_WIDTH]),
                      int(st[cv2.CC_STAT_HEIGHT]))
        if h < lh * 0.45 or h > lh * 2.2 or w < lh * 0.45:
            continue
        sub = rest[y:y + h, x:x + w]
        if cv2.countNonZero(sub) < lh * lh * 0.04:
            continue
        crop = _crop(cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR), [x, y, x + w, y + h], pad=int(lh * 0.25))
        text, score = eng.recognize(crop)
        if not norm(text) or score < 0.6:
            continue
        out.append(OcrLine(text=text, bbox=[float(x), float(y), float(x + w), float(y + h)], score=score,
                           source=eng.name + "-recovered", status="recovered"))
    return out


@dataclass
class ImageOcr:
    lines: list[OcrLine]
    preprocessing: list[str]
    warnings: list[str]
    engine: str
    conflicts: list[dict]
    image: object            # gambar grayscale yang dipakai (setelah preprocessing terpilih)
    flags: list[list[bool]] = field(default_factory=list)
    ambiguous: bool = False


def ocr_image(gray, cfg: PipelineConfig, full_page: bool = True) -> ImageOcr:
    """OCR satu gambar grayscale: preprocessing terjaga, PP-OCRv6, cross-check, lalu deteksi garis bawah."""
    import cv2
    eng = get_engine(cfg.size, cfg.model_dir, cfg.threads, cfg.download)
    if eng is None:
        raise RuntimeError("pp-ocrv6 unavailable")
    pre: list[str] = []
    warns: list[str] = []
    img = gray
    lines = eng.page(cv2.cvtColor(img, cv2.COLOR_GRAY2BGR))
    # normalisasi resolusi: huruf terlalu kecil -> perbesar 2x lalu bandingkan
    hs = sorted(ln.bbox[3] - ln.bbox[1] for ln in lines)
    if hs and hs[len(hs) // 2] < MIN_CHAR_PX:
        up = cv2.resize(img, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
        l2 = eng.page(cv2.cvtColor(up, cv2.COLOR_GRAY2BGR))
        if _quality(l2) > _quality(lines) * 1.02:
            for ln in l2:
                ln.bbox = [v / 2 for v in ln.bbox]
                ln.chars = [[v / 2 for v in c] for c in ln.chars]
            lines = l2
            pre.append("upscale(2x)")
    for name, var in candidate_variants(img):
        lv = eng.page(cv2.cvtColor(var, cv2.COLOR_GRAY2BGR))
        if _quality(lv) > _quality(lines) * 1.02:
            lines, img = lv, var
            pre.append(name)
        else:
            pre.append(f"{name}:ditolak(tidak lebih baik)")
    # orientasi: hampir tidak ada teks terbaca -> coba putar 90/180/270
    if _quality(lines) < 20:
        for k, code in ((90, cv2.ROTATE_90_CLOCKWISE), (180, cv2.ROTATE_180), (270, cv2.ROTATE_90_COUNTERCLOCKWISE)):
            rv = cv2.rotate(img, code)
            lv = eng.page(cv2.cvtColor(rv, cv2.COLOR_GRAY2BGR))
            if _quality(lv) > max(20, _quality(lines) * 2):
                lines, img = lv, rv
                pre.append(f"rotate({k})")
                break
    # pemicu cross-check
    # baris yang hilang dari deteksi (mis. ★ sendirian, nomor kecil): area tinta yang tidak tertutup baris mana pun
    recovered = recover_uncovered(img, lines, eng)
    if recovered:
        lines = lines + recovered
        warns.append(f"{len(recovered)} area teks di luar deteksi baris dibaca ulang")
    idx = {i for i, ln in enumerate(lines)
           if ln.score < LOW_SCORE or non_jis(ln.text) or _KANA_SIZE_RISK.search(ln.text) or unbalanced(ln.text)}
    sflag, swarn = structure_flags([lines[i] for r in reading_rows(lines) for i in r])
    if sflag:
        order = [i for r in reading_rows(lines) for i in r]
        idx |= {order[k] for k in sflag if k < len(order)}
    warns += swarn
    second = get_engine(cfg.crosscheck_size, cfg.model_dir, cfg.threads, cfg.download) \
        if cfg.crosscheck_size else None
    engine = eng.name
    conflicts: list[dict] = []
    if idx and (second is not None or cfg.tesseract_cmd):
        conflicts = crosscheck(cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), lines, idx, second,
                               cfg.tesseract_cmd, cfg.tesseract_lang)
        engine += "+xcheck(" + ",".join(x for x in [second.name if second else None,
                                                     "tesseract" if cfg.tesseract_cmd else None] if x) + ")"
    for ln in lines:
        fixed, applied = jp_fixups(ln.text)
        if applied:
            if len(norm(fixed)) != len(norm(ln.text)):
                ln.chars = []
            ln.alternatives = {**ln.alternatives, "before_fixups": ln.text}
            ln.text = fixed
            if ln.status == "ok":
                ln.status = "normalized"
        if non_jis(ln.text):
            if full_page and is_furniture(ln, img.shape[0]):
                # header/footer/watermark berbahasa Cina (mis. "小程序：日语…") di tepi halaman: bukan isi soal.
                # Tetap disimpan di detail (provenance), tapi tidak masuk teks dan tidak memblokir review.
                ln.status = "furniture"
                warns.append(f"header/watermark non-Jepang di tepi halaman dipisahkan: {ln.text[:30]}")
                continue
            warns.append(f"huruf non-Jepang tersisa: {''.join(non_jis(ln.text))}")
            ln.status = "conflict"
    _, flags, ambiguous = underline_lines(img, lines)
    return ImageOcr(lines, pre, warns, engine, conflicts, img, flags, ambiguous)


FURNITURE_TOP = 0.09     # bagian atas halaman (rasio tinggi) tempat header/watermark
FURNITURE_BOTTOM = 0.94  # mulai dari sini dianggap footer


def is_furniture(ln: OcrLine, height: int) -> bool:
    """Baris tepi halaman yang memuat huruf di luar JIS (Hanzi sederhana) = header/footer/watermark, bukan soal."""
    if not height or not non_jis(ln.text):
        return False
    return ln.bbox[3] <= height * FURNITURE_TOP or ln.bbox[1] >= height * FURNITURE_BOTTOM


def process_page(data: bytes, mime: str, page_no: int, route: dict | None, cfg: PipelineConfig) -> PageOcr:
    """Ekstraksi satu halaman scan/mixed/gambar. route = PageRoute.to_dict() (None = scan penuh)."""
    from app.services import page_router as pr
    from app.services import underline as ul
    t0 = time.monotonic()
    kind = (route or {}).get("route") or ("scan" if mime == "application/pdf" else "image")
    all_lines: list[OcrLine] = []
    flags: list[list[bool]] = []
    conflicts: list[dict] = []
    pre: list[str] = []
    warns: list[str] = []
    ambiguous = False
    engine = ""
    to_points = 1.0
    page_img = None  # gambar halaman penuh (piksel) bila bbox baris dalam piksel; dipakai baca ulang 縦書き
    if mime != "application/pdf":
        r = ocr_image(load_image(data), cfg)
        page_img = r.image
        all_lines, flags, ambiguous = r.lines, r.flags, r.ambiguous
        pre, warns, engine, conflicts = r.preprocessing, r.warnings, r.engine, r.conflicts
    elif kind == "mixed":
        import pymupdf
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            page = doc[page_no - 1]
            tl = pr.text_layer_lines(page)
        text_lines = [OcrLine(text=t.text, bbox=t.bbox, score=1.0, chars=t.chars, source="text_layer") for t in tl]
        # garis bawah text layer: render halaman sekali
        full, zoom = render_page(data, page_no, 150)
        scaled = [OcrLine(text=t.text, bbox=[v * zoom for v in t.bbox], score=1.0,
                          chars=[[v * zoom for v in c] for c in t.chars]) for t in text_lines]
        _, tflags, amb1 = underline_lines(full, scaled)
        ambiguous |= amb1
        ocr_lines: list[OcrLine] = []
        oflags: list[list[bool]] = []
        for reg in (route or {}).get("ocr_regions") or []:
            gray, z = render_page(data, page_no, cfg.dpi, reg)
            r = ocr_image(gray, cfg, full_page=False)
            lines, engine = r.lines, r.engine
            for c in r.conflicts:  # bbox konflik -> point PDF halaman
                b = c["bbox"]
                c["bbox"] = [b[0] / z + reg[0], b[1] / z + reg[1], b[2] / z + reg[0], b[3] / z + reg[1]]
            conflicts += r.conflicts
            ambiguous |= r.ambiguous
            pre += r.preprocessing
            warns += r.warnings
            f2 = r.flags
            for ln in lines:  # piksel crop -> point PDF halaman
                ln.bbox = [ln.bbox[0] / z + reg[0], ln.bbox[1] / z + reg[1], ln.bbox[2] / z + reg[0], ln.bbox[3] / z + reg[1]]
                ln.chars = [[c[0] / z + reg[0], c[1] / z + reg[1], c[2] / z + reg[0], c[3] / z + reg[1]] for c in ln.chars]
            ocr_lines += lines
            oflags += f2
        # hindari duplikasi: baris OCR yang menimpa baris text layer dibuang
        keep = []
        for ln, f in zip(ocr_lines, oflags):
            b = pr.Region(*ln.bbox)
            if any(b.overlap(pr.Region(*t.bbox)) > 0.5 * max(1.0, b.area) for t in text_lines):
                continue
            keep.append((ln, f))
        all_lines = text_lines + [k[0] for k in keep]
        flags = tflags + [k[1] for k in keep]
        engine = "text_layer+" + (engine or "ocr")
        to_points = 1.0
    else:
        gray, zoom = render_page(data, page_no, cfg.dpi)
        r = ocr_image(gray, cfg)
        page_img = r.image
        all_lines, flags, ambiguous = r.lines, r.flags, r.ambiguous
        pre, warns, engine, conflicts = r.preprocessing, r.warnings, r.engine, r.conflicts
        to_points = 1 / zoom
        for c in conflicts:
            c["bbox"] = [round(v * to_points, 1) for v in c["bbox"]]
    all_lines, flags, n_vertical = merge_vertical(all_lines, flags)
    if n_vertical and page_img is not None:
        eng = get_engine(cfg.size, cfg.model_dir, cfg.threads, cfg.download)
        for ln in all_lines:
            if not ln.alternatives.get("vertical_columns") or eng is None:
                continue
            new = reread_vertical(page_img, ln.bbox, eng)
            old_n = len(norm(ln.text))
            if new and 0.8 * old_n <= len(new) <= 1.25 * old_n + 2:
                fixed, _ = jp_fixups(new)
                if fixed != ln.text:
                    ln.alternatives = {**ln.alternatives, "before_vertical_reread": ln.text}
                    ln.text, ln.chars = fixed, []
    if n_vertical:
        warns.append(f"{n_vertical} blok teks tegak (縦書き) disusun ulang kanan-ke-kiri; garis bawah samping tidak "
                     "dideteksi otomatis, periksa manual")
    if any(ln.status == "furniture" for ln in all_lines):
        content = [k for k, ln in enumerate(all_lines) if ln.status != "furniture"]
        furniture = [ln for ln in all_lines if ln.status == "furniture"]
        all_lines = [all_lines[k] for k in content] + furniture
        flags = [flags[k] for k in content] if len(flags) >= len(content) else flags
        content_lines = all_lines[:len(content)]
    else:
        content_lines = all_lines
    text, spans = compose(content_lines, flags, page_no, ul.METHOD_SCAN if kind != "mixed" else "mixed_geometry",
                          to_points)
    scores = [ln.score for ln in content_lines if ln.source != "text_layer"]
    conf = (sum(scores) / len(scores)) if scores else (1.0 if all_lines else None)
    unresolved = [c for c in conflicts if c["resolution"] == "needs_review"]
    status = "extracted"
    if not norm(text):
        status = "blank_or_noncontent"
    elif unresolved or (conf is not None and conf < REVIEW_SCORE) or ambiguous or \
            any(ln.status == "conflict" for ln in all_lines):
        status = "needs_review"
    if ambiguous:
        warns.append("ada garis di bawah teks yang tidak bisa dipastikan sebagai garis bawah")
    lines_out = [{"text": ln.text, "bbox": [round(v * (to_points if ln.source != "text_layer" else 1.0), 1)
                                             for v in ln.bbox],
                  "score": round(ln.score, 3), "source": ln.source, "status": ln.status,
                  **({"alternatives": ln.alternatives} if ln.alternatives else {})} for ln in all_lines]
    return PageOcr(page=page_no, route=kind, status=status, text=text,
                   confidence=round(conf, 4) if conf is not None else None, engine=engine[:64],
                   lines=lines_out, conflicts=conflicts, underlines=spans, underline_ambiguous=ambiguous,
                   preprocessing=pre, warnings=list(dict.fromkeys(warns))[:30],
                   seconds=round(time.monotonic() - t0, 2), chars=len(norm(ul.plain(text) or "")))
