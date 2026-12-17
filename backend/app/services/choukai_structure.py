"""Deteksi struktur Choukai (聴解) dari transkrip bertimestamp satu audio utuh.

Masukan: segmen transkrip global ``[{start_time, end_time, text, confidence?}]`` (hasil worker faster-whisper
yang sudah ada) dan template struktur ujian yang bisa dikonfigurasi (mis. Mondai 1-5 = 6/7/6/14/3 soal).
Keluaran: Mondai, nomor soal, batas audio setiap soal (klip virtual dari file asli), confidence, dan anomali.

Prinsip (lihat spesifikasi Choukai bagian 6):
- Batas soal TIDAK pernah dibagi rata menurut durasi. Batas berasal dari penanda yang diucapkan narator:
  問題一 (Mondai) dan 一番 (nomor soal), ditambah 例 (contoh) agar contoh tidak dihitung sebagai soal 1.
- ASR menulis penanda dalam banyak bentuk (問題1, 問題１, もんだいいち, 1番, いちばん, 一番). Semua dinormalisasi,
  teks asli tetap disimpan untuk audit.
- 一番 juga berarti "paling" (一番大切). Kandidat dinilai dari posisinya: penanda yang berdiri sendiri atau di
  awal segmen dan diikuti tanda baca kuat; yang menempel ke kata lain hanya diterima bila memang nomor yang
  diharapkan berikutnya, dengan confidence rendah.
- Nomor soal di-reset setiap Mondai baru. Penanda ganda tidak membuat soal ganda. Penanda yang hilang tidak
  menggeser nomor lain: soal itu ditandai ``missing`` dan seluruh materi menjadi ``needs_review``.
- Tidak ada yang dikarang: pertanyaan, pilihan, dan kunci tidak dibuat di sini.

Modul ini murni Python tanpa dependensi supaya bisa dipakai API maupun worker dan diuji tanpa database.
Ambang confidence belum dikalibrasi dengan audio nyata dan bisa diatur lewat ``DetectionConfig``.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass, field, replace

# ---------------------------------------------------------------------------------------------- template


@dataclass(frozen=True)
class TemplateSection:
    mondai: int
    question_count: int


@dataclass(frozen=True)
class ChoukaiTemplate:
    code: str
    sections: tuple[TemplateSection, ...]

    @property
    def total_questions(self) -> int:
        return sum(s.question_count for s in self.sections)

    def section(self, mondai: int) -> TemplateSection | None:
        return next((s for s in self.sections if s.mondai == mondai), None)

    @classmethod
    def from_dict(cls, data: dict) -> ChoukaiTemplate:
        """``{"template_code": ..., "sections": [{"mondai": 1, "question_count": 6}, ...]}``."""
        raw = data.get("sections") or []
        sections = tuple(TemplateSection(int(s["mondai"]), int(s["question_count"])) for s in raw)
        tpl = cls(code=str(data.get("template_code") or data.get("code") or "custom"), sections=sections)
        tpl.validate()
        return tpl

    def validate(self) -> None:
        if not self.sections:
            raise ValueError("Template harus punya minimal satu Mondai")
        nums = [s.mondai for s in self.sections]
        if len(set(nums)) != len(nums):
            raise ValueError("Nomor Mondai dalam template tidak boleh ganda")
        if nums != sorted(nums):
            raise ValueError("Mondai dalam template harus berurutan naik")
        for s in self.sections:
            if s.mondai < 1 or s.mondai > 20:
                raise ValueError(f"Nomor Mondai {s.mondai} di luar rentang 1-20")
            if s.question_count < 1 or s.question_count > 50:
                raise ValueError(f"Jumlah soal Mondai {s.mondai} harus 1-50")


@dataclass(frozen=True)
class DetectionConfig:
    include_marker_in_clip: bool = True   # audio_start = awal penanda (True) atau segmen sesudahnya (False)
    review_threshold: float = 0.6         # overall_confidence di bawah ini -> needs_review
    high_threshold: float = 0.85
    min_question_seconds: float = 8.0     # klip lebih pendek dari ini mencurigakan
    max_question_seconds: float = 360.0   # klip lebih panjang dari ini mencurigakan (mungkin penanda hilang)
    # Waktu penanda di tengah segmen hanya taksiran (±1,5 detik pada audio asli 2015). Batas soal dimajukan sedikit
    # supaya kata 「N番」 tidak terpotong; yang ikut hanya ujung jeda menjawab soal sebelumnya.
    lead_in_seconds: float = 1.5


# ----------------------------------------------------------------------------------------- normalisasi

_KANJI_DIGIT = {"〇": 0, "零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
_KANA_DIGIT = [  # urutan penting: bentuk terpanjang dulu
    ("きゅう", 9), ("しち", 7), ("なな", 7), ("ろく", 6), ("はち", 8), ("よん", 4), ("さん", 3), ("いち", 1),
    ("に", 2), ("し", 4), ("ご", 5), ("く", 9),
]
_KANJI_NUM = "〇零一二三四五六七八九十"
_KANA_NUM = r"(?:じゅう)?(?:きゅう|しち|なな|ろく|はち|よん|さん|いち|に|し|ご|く)|じゅう"

# Penanda Mondai: 問題1 / 問題一 / もんだいいち / Mondai 1
_MONDAI_RE = re.compile(
    rf"(?:問題|もんだい)\s*(?P<num>[0-9]{{1,2}}|[{_KANJI_NUM}]{{1,3}}|{_KANA_NUM})"
    r"|mondai\s*(?P<rnum>[0-9]{1,2})",
    re.IGNORECASE,
)
# Penanda nomor soal: 1番 / 一番 / いちばん. Lookbehind menolak 第一番 dan angka yang menempel ke angka lain.
_QUESTION_RE = re.compile(
    rf"(?<![0-9{_KANJI_NUM}第])(?P<num>[0-9]{{1,2}}|[{_KANJI_NUM}]{{1,3}}|{_KANA_NUM})\s*(?:番|ばん)"
)
_EXAMPLE_RE = re.compile(r"(?:^|(?<=[。、．，！？!?\s]))(?:例|れい)(?=$|[。、．，！？!?\s:：])")
# 一番目 (pertama), 3番線 (peron), 1番地, 1番号 ... bukan penanda soal
_NOT_MARKER_SUFFIX = set("目線地号手組台館街町通星人")
_STRONG_AFTER = set("。、．，！？!?:：　 ") | {""}
_FILLER_PREFIX = re.compile(r"^(?:[\s。、．，「」『』（）()…ー〜~・]|えー|えっと|では|じゃ|それでは|はい)*")


def normalize_text(text: str) -> str:
    """NFKC (angka/huruf lebar penuh -> ASCII) dan katakana -> hiragana, spasi dirapikan."""
    t = unicodedata.normalize("NFKC", text or "")
    t = "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in t)
    return re.sub(r"\s+", " ", t).strip()


def parse_number(token: str) -> int | None:
    """'12' / '十二' / 'じゅうに' -> 12. None bila bukan bilangan 0-99 yang sah."""
    token = token.strip()
    if not token:
        return None
    if token.isdigit():
        return int(token)
    if all(c in _KANJI_NUM for c in token):
        if "十" not in token:
            return _KANJI_DIGIT[token] if len(token) == 1 else None
        tens, _, ones = token.partition("十")
        if len(tens) > 1 or len(ones) > 1 or "十" in ones:
            return None
        t = _KANJI_DIGIT.get(tens, None) if tens else 1
        o = _KANJI_DIGIT.get(ones, None) if ones else 0
        return None if t is None or o is None else t * 10 + o
    # kana
    value, rest = 0, token
    if rest.startswith("じゅう"):
        value, rest = 10, rest[3:]
    if not rest:
        return value or None
    for kana, digit in _KANA_DIGIT:
        if rest == kana:
            return value + digit
    return None


# ------------------------------------------------------------------------------------------- kandidat


@dataclass
class Marker:
    kind: str            # mondai | question | example
    number: int | None
    time: float          # perkiraan waktu penanda (detik, global)
    segment_index: int
    raw_text: str        # teks segmen asli (audit)
    matched: str         # potongan yang cocok setelah normalisasi
    position_score: float
    asr_confidence: float | None

    @property
    def confidence(self) -> float:
        c = self.position_score
        if self.asr_confidence is not None:
            c *= 0.7 + 0.3 * max(0.0, min(1.0, self.asr_confidence))
        return round(c, 3)


_CHARS_PER_SECOND = 7.0   # kecepatan bicara narator JLPT (karakter Jepang per detik), untuk menaksir posisi di segmen


def _seg_time(seg: dict, offset: int, length: int) -> float:
    """Taksir waktu sebuah posisi karakter di dalam segmen. Whisper sering memasukkan jeda menjawab (10–20 detik) ke
    dalam segmen yang sama dengan penanda berikutnya ("…ですか [jeda] 3番会社で…"). Bila segmen jauh lebih panjang dari
    waktu bicaranya, jeda itu ditaruh sebelum penanda: penanda diukur mundur dari akhir segmen."""
    start, end = float(seg["start_time"]), float(seg["end_time"])
    if length <= 0 or end <= start:
        return start
    linear = start + (end - start) * (offset / length)
    if offset > 0 and (end - start) - length / _CHARS_PER_SECOND > 3.0:
        linear = max(linear, end - (length - offset) / _CHARS_PER_SECOND)
    return round(min(linear, end), 3)


def _position_score(norm: str, start: int, end: int) -> float:
    before = norm[:start]
    after = norm[end:end + 1]
    at_start = _FILLER_PREFIX.sub("", before) == ""
    after_strong = after in _STRONG_AFTER
    if at_start and after_strong:
        return 1.0
    if at_start:
        return 0.75      # "1番 男の人と…" tanpa tanda baca
    if before.rstrip()[-1:] in "。．！？!?" and after_strong:
        return 0.85
    if after_strong:
        return 0.55
    return 0.3           # menempel di tengah kalimat: kemungkinan besar 一番 = "paling"


# Kalimat instruksi resmi yang hanya muncul tepat setelah penanda Mondai ("問題1では、まず質問を聞いてください…").
_INSTRUCTION_RE = re.compile(
    r"(?:では|は)?[\s、。,]*(?:まず|最初に)?\s*(?:質問を聞いて|話を聞いて|問題用紙|選択肢|メモを?と|"
    r"内容を聞いて|全体として|返事を聞いて|最もよいもの|最も良いもの|練習しましょう)")


def _instruction_follows(segments: list[dict], i: int, norm: str, end: int) -> bool:
    """Apakah teks tepat setelah penanda (segmen yang sama + segmen berikutnya s.d. ~25 detik) berupa instruksi Mondai.
    Transkripsi nyata sering menggabungkan 「問題1」 dengan instruksinya dalam satu kalimat, kadang tanpa tanda baca."""
    tail = norm[end:end + 60]
    t0 = float(segments[i]["end_time"])
    for seg in segments[i + 1:i + 4]:
        if float(seg["start_time"]) - t0 > 25:
            break
        tail += " " + normalize_text(seg.get("text") or "")
    if _INSTRUCTION_RE.match(tail[:80].lstrip()) and not re.match(r"\s*は(?!\s*問題用紙)", tail):
        return True
    # "問題1問題1では…" / "問題3 問題3では…": hanya bila langsung disusul jeda, "では", atau pengulangan 問題
    return bool(re.match(r"\s*(?:では|[、。]|問題|$)|\s", tail)) and bool(
        re.search(r"質問を聞いて|話を聞いて|問題用紙", tail[:40]))


# Kalimat pembuka soal: "N番 大学で男の学生と女の学生が話しています" / "インタビューをしています"
_SCENE_RE = re.compile(r"話しています|話をしています|話していました|インタビューをしています|説明しています|聞いています")
# "最も良いものは3番です" (pengumuman jawaban contoh) dan "1番2番 問題用紙に…" (instruksi) bukan awal soal
_ANSWER_AFTER = re.compile(r"^\s*(?:です|でした|ですから|だ|か)")
_INSTRUCTION_AFTER = re.compile(r"^\s*(?:[0-9]{1,2}\s*番|問題用紙|は問題用紙|の問題)")


def _question_context(segments: list[dict], i: int, norm: str, start: int, end: int, score: float) -> float:
    """Sesuaikan skor penanda soal dengan konteks kalimat di sekitarnya (transkrip nyata jarang bertanda baca)."""
    after = norm[end:end + 60]
    if _ANSWER_AFTER.match(after) or _INSTRUCTION_AFTER.match(after):
        return 0.1
    tail = after
    if not after.strip() and i + 1 < len(segments):    # penanda di akhir segmen: lihat kalimat berikutnya
        tail += " " + normalize_text(segments[i + 1].get("text") or "")[:50]
    prev = normalize_text(segments[i - 1].get("text") or "") if i > 0 and start == 0 else ""
    if (_SCENE_RE.search(tail[:60]) or norm[max(0, start - 6):start].rstrip().endswith("始めます")
            or prev.rstrip("。 ").endswith("始めます")):
        return max(score, 0.9)
    return score


def find_markers(segments: list[dict]) -> list[Marker]:
    out: list[Marker] = []
    for i, seg in enumerate(segments):
        raw = seg.get("text") or ""
        norm = normalize_text(raw)
        conf = seg.get("confidence")
        found: list[Marker] = []
        mondai_spans: list[tuple[int, int]] = []
        for m in _MONDAI_RE.finditer(norm):
            num = parse_number(m.group("num") or m.group("rnum") or "")
            if num is None:
                continue
            mondai_spans.append((m.start(), m.end()))
            score = _position_score(norm, m.start(), m.end())
            if score < 0.9 and _instruction_follows(segments, i, norm, m.end()):
                score = 0.9                                # 問題Nでは、まず質問を聞いて… = penanda Mondai yang sah
            found.append(Marker("mondai", num, _seg_time(seg, m.start(), len(norm)), i, raw, m.group(0),
                                score, conf))
        for m in _QUESTION_RE.finditer(norm):
            if norm[m.end():m.end() + 1] in _NOT_MARKER_SUFFIX:
                continue
            if any(a <= m.start() < b for a, b in mondai_spans):
                continue
            num = parse_number(m.group("num"))
            if num is None or num < 1:
                continue
            score = _question_context(segments, i, norm, m.start(), m.end(),
                                      _position_score(norm, m.start(), m.end()))
            found.append(Marker("question", num, _seg_time(seg, m.start(), len(norm)), i, raw, m.group(0),
                                score, conf))
        for m in _EXAMPLE_RE.finditer(norm):
            score = _position_score(norm, m.start(), m.end())
            if score >= 0.75:
                found.append(Marker("example", None, _seg_time(seg, m.start(), len(norm)), i, raw, m.group(0),
                                    score, conf))
        found.sort(key=lambda mk: mk.time)
        out.extend(found)
    return out


# -------------------------------------------------------------------------------------------- hasil


@dataclass
class Anomaly:
    code: str
    message: str
    time: float | None = None
    mondai: int | None = None
    question: int | None = None


@dataclass
class QuestionResult:
    mondai: int
    number: int
    status: str                       # detected | missing
    marker_start: float | None = None
    audio_start: float | None = None
    speech_end: float | None = None   # akhir ucapan terakhir sebelum penanda berikutnya
    audio_end: float | None = None    # = next_marker_start (termasuk jeda menjawab) atau akhir Mondai
    next_marker_start: float | None = None
    marker_text: str | None = None
    marker_raw: str | None = None
    marker_confidence: float = 0.0
    sequence_confidence: float = 0.0
    boundary_confidence: float = 0.0
    overall_confidence: float = 0.0
    needs_review: bool = True
    segment_range: tuple[int, int] | None = None   # indeks segmen [awal, akhir] (inklusif)


@dataclass
class SectionResult:
    mondai: int
    expected_questions: int
    status: str                       # detected | missing
    start_time: float | None = None
    end_time: float | None = None
    example_start: float | None = None
    marker_confidence: float = 0.0
    questions: list[QuestionResult] = field(default_factory=list)

    @property
    def detected_questions(self) -> int:
        return sum(1 for q in self.questions if q.status == "detected")


@dataclass
class StructureResult:
    template_code: str
    status: str                       # ready | needs_review
    total_expected: int
    total_detected: int
    sections: list[SectionResult]
    anomalies: list[Anomaly]

    def to_dict(self) -> dict:
        d = asdict(self)
        for s, sec in zip(d["sections"], self.sections, strict=True):
            s["detected_questions"] = sec.detected_questions
        return d


# -------------------------------------------------------------------------------------- state machine


def _sequence_conf(mk: Marker) -> float:
    """Penanda yang jelas = 1.0. Penanda di awal kalimat tanpa tanda baca ("1番 男の人…" atau "一番好き…") tetap
    dipakai tetapi wajib ditinjau bila tidak tergantikan penanda yang jelas."""
    return 1.0 if mk.position_score >= 0.85 else 0.55


@dataclass
class _Accepted:
    marker: Marker
    sequence_confidence: float


def _accept_markers(markers: list[Marker], tpl: ChoukaiTemplate, anomalies: list[Anomaly]):
    """Berjalan di garis waktu. Kembalikan {mondai: (marker_mondai|None, example|None, {no: _Accepted})}."""
    state: dict[int, dict] = {s.mondai: {"marker": None, "example": None, "questions": {}} for s in tpl.sections}
    order = [s.mondai for s in tpl.sections]
    current: int | None = None
    last_q = 0

    for mk in markers:
        if mk.kind == "mondai":
            sec = tpl.section(mk.number)
            if sec is None:
                anomalies.append(Anomaly("mondai_outside_template",
                                         f"Penanda 問題{mk.number} tidak ada di template, diabaikan",
                                         mk.time, mk.number))
                continue
            if mk.number == current:
                continue                                   # narator mengulang nama Mondai: bukan Mondai baru
            if mk.position_score < 0.5:
                anomalies.append(Anomaly("weak_mondai_marker",
                                         f"Kata 問題{mk.number} di tengah kalimat, bukan penanda Mondai",
                                         mk.time, mk.number))
                continue
            if current is not None and order.index(mk.number) < order.index(current):
                anomalies.append(Anomaly("mondai_out_of_order",
                                         f"問題{mk.number} muncul setelah 問題{current}, diabaikan",
                                         mk.time, mk.number))
                continue
            if mk.position_score < 0.5:
                anomalies.append(Anomaly("weak_mondai_marker",
                                         f"Kata 問題{mk.number} di tengah kalimat, bukan penanda Mondai",
                                         mk.time, mk.number))
                continue
            expected_next = order[0] if current is None else (
                order[order.index(current) + 1] if order.index(current) + 1 < len(order) else None)
            if expected_next is not None and mk.number != expected_next:
                skipped = order[order.index(expected_next):order.index(mk.number)]
                anomalies.append(Anomaly("mondai_skipped",
                                         f"Penanda Mondai {', '.join(map(str, skipped))} tidak terdeteksi",
                                         mk.time, mk.number))
            current, last_q = mk.number, 0
            state[current]["marker"] = mk
            continue

        if current is None:
            if mk.kind == "question" and mk.number == 1 and mk.position_score >= 0.75:
                current, last_q = order[0], 0              # penanda Mondai pertama terlewat oleh ASR
                anomalies.append(Anomaly("mondai_inferred",
                                         f"Penanda 問題{current} tidak terdeteksi, soal pertama dianggap Mondai {current}",
                                         mk.time, current))
            else:
                continue

        if mk.kind == "example":
            if last_q == 0 and state[current]["example"] is None:
                state[current]["example"] = mk
            continue

        sec = tpl.section(current)
        n = mk.number
        nxt_idx = order.index(current) + 1
        if n == 1 and last_q == sec.question_count and nxt_idx < len(order) and mk.position_score >= 1.0:
            # Nomor kembali ke 1 setelah Mondai ini lengkap: penanda Mondai berikutnya terlewat oleh ASR
            current, last_q = order[nxt_idx], 0
            anomalies.append(Anomaly("mondai_inferred",
                                     f"Penanda 問題{current} tidak terdeteksi, disimpulkan dari nomor yang kembali ke 1番",
                                     mk.time, current))
            state[current]["questions"][1] = _Accepted(mk, 0.6)
            last_q = 1
            continue
        if n > sec.question_count:
            if mk.position_score >= 0.75:
                anomalies.append(Anomaly("question_outside_template",
                                         f"{n}番 melebihi {sec.question_count} soal di template Mondai {current}",
                                         mk.time, current, n))
            continue
        if n == last_q and n in state[current]["questions"]:
            prev = state[current]["questions"][n]
            if prev.marker.position_score < 1.0 and mk.position_score > prev.marker.position_score:
                # Penanda tentatif (mis. "一番好き…" di awal kalimat) diganti penanda yang jelas berdiri sendiri
                state[current]["questions"][n] = _Accepted(mk, _sequence_conf(mk))
                continue
        if n <= last_q:
            if n == last_q and mk.position_score >= 0.75:
                anomalies.append(Anomaly("duplicate_marker", f"Penanda {n}番 terdeteksi dua kali, yang kedua diabaikan",
                                         mk.time, current, n))
            continue                                       # mundur: hampir pasti 一番 = "paling"
        expected = last_q + 1
        if n == expected:
            if mk.position_score < 0.85:
                if n < 2 or mk.position_score <= 0.1 or not mk.matched[:1].isdigit():
                    if mk.position_score < 0.5:
                        continue                           # 一番 = "paling", jawaban contoh, atau instruksi
                    state[current]["questions"][n] = _Accepted(mk, _sequence_conf(mk))
                    last_q = n
                    continue
                # Nomor berikutnya yang tepat (2番, 3番, …) di dalam Mondai yang sedang berjalan: urutan adalah
                # bukti kuat walau transkrip menempelkannya ke kalimat lain ("…ですか3番会社で…").
                mk = replace(mk, position_score=0.85)
            state[current]["questions"][n] = _Accepted(mk, _sequence_conf(mk))
            last_q = n
            continue
        if True:
            if mk.position_score < 0.75:
                continue                                   # lompatan nomor hanya dipercaya dari penanda yang jelas
            anomalies.append(Anomaly("question_skipped",
                                     f"Mondai {current}: penanda {expected}番"
                                     f"{'' if n - expected == 1 else f'–{n - 1}番'} tidak terdeteksi",
                                     mk.time, current, expected))
            state[current]["questions"][n] = _Accepted(mk, 0.6)
            last_q = n
    return state


def _last_speech_end(segments: list[dict], start: float, end: float) -> tuple[float | None, tuple[int, int] | None]:
    idx = [i for i, s in enumerate(segments) if float(s["start_time"]) >= start - 1e-6
           and float(s["start_time"]) < end - 1e-6]
    if not idx:
        return None, None
    return min(float(segments[idx[-1]]["end_time"]), end), (idx[0], idx[-1])


def detect_structure(segments: list[dict], template: ChoukaiTemplate,
                     cfg: DetectionConfig | None = None, audio_duration: float | None = None) -> StructureResult:
    cfg = cfg or DetectionConfig()
    template.validate()
    segs = sorted((s for s in segments if (s.get("text") or "").strip()), key=lambda s: float(s["start_time"]))
    anomalies: list[Anomaly] = []
    if not segs:
        anomalies.append(Anomaly("empty_transcript", "Transkrip kosong, struktur tidak bisa dideteksi"))
    markers = find_markers(segs)
    state = _accept_markers(markers, template, anomalies)
    media_end = max([audio_duration or 0.0] + [float(s["end_time"]) for s in segs])

    # Titik-titik batas berurutan: awal Mondai dan awal soal. Batas akhir sesuatu = titik berikutnya.
    points: list[float] = []
    for st in state.values():
        if st["marker"]:
            points.append(st["marker"].time)
        if st["example"]:
            points.append(st["example"].time)
        points.extend(a.marker.time for a in st["questions"].values())
    points = sorted(set(points))

    def next_point(t: float) -> float | None:
        return next((p for p in points if p > t + 1e-6), None)

    sections: list[SectionResult] = []
    for ts in template.sections:
        st = state[ts.mondai]
        accepted: dict[int, _Accepted] = st["questions"]
        first_q = min((a.marker.time for a in accepted.values()), default=None)
        start = st["marker"].time if st["marker"] else (st["example"].time if st["example"] else first_q)
        sec = SectionResult(mondai=ts.mondai, expected_questions=ts.question_count,
                            status="detected" if start is not None else "missing", start_time=start,
                            example_start=st["example"].time if st["example"] else None,
                            marker_confidence=st["marker"].confidence if st["marker"] else 0.0)
        if start is None:
            anomalies.append(Anomaly("mondai_missing", f"Mondai {ts.mondai} tidak terdeteksi sama sekali",
                                     mondai=ts.mondai))
        sections.append(sec)

        for n in range(1, ts.question_count + 1):
            acc = accepted.get(n)
            if acc is None:
                sec.questions.append(QuestionResult(mondai=ts.mondai, number=n, status="missing"))
                if start is not None:
                    anomalies.append(Anomaly("question_missing", f"Mondai {ts.mondai} soal {n} tidak terdeteksi",
                                             mondai=ts.mondai, question=n))
                continue
            mk = acc.marker
            nxt = next_point(mk.time)
            end = max(nxt - cfg.lead_in_seconds, mk.time + 0.5) if nxt is not None else media_end
            audio_start = max(0.0, mk.time - cfg.lead_in_seconds)
            if not cfg.include_marker_in_clip:
                after = next((float(s["start_time"]) for s in segs[mk.segment_index + 1:]
                              if float(s["start_time"]) < end), None)
                audio_start = after if after is not None else mk.time
            speech_end, seg_range = _last_speech_end(segs, mk.time, end)
            duration = end - audio_start
            boundary = 1.0 if nxt is not None else 0.8
            if duration < cfg.min_question_seconds:
                boundary = min(boundary, 0.4)
                anomalies.append(Anomaly("question_too_short",
                                         f"Mondai {ts.mondai} soal {n} hanya {duration:.1f} detik",
                                         mk.time, ts.mondai, n))
            elif duration > cfg.max_question_seconds:
                boundary = min(boundary, 0.5)
                anomalies.append(Anomaly("question_too_long",
                                         f"Mondai {ts.mondai} soal {n} {duration:.0f} detik, mungkin penanda berikutnya hilang",
                                         mk.time, ts.mondai, n))
            if (n + 1) <= ts.question_count and (n + 1) not in accepted:
                boundary = min(boundary, 0.5)              # akhir soal ini ikut menampung soal yang hilang
            overall = round(min(mk.confidence, acc.sequence_confidence, boundary), 3)
            sec.questions.append(QuestionResult(
                mondai=ts.mondai, number=n, status="detected", marker_start=mk.time, audio_start=audio_start,
                speech_end=speech_end, audio_end=end, next_marker_start=nxt, marker_text=mk.matched,
                marker_raw=mk.raw_text, marker_confidence=mk.confidence,
                sequence_confidence=acc.sequence_confidence, boundary_confidence=boundary,
                overall_confidence=overall, needs_review=overall < cfg.review_threshold, segment_range=seg_range))

    for i, sec in enumerate(sections):
        if sec.start_time is None:
            continue
        later = [s.start_time for s in sections[i + 1:] if s.start_time is not None]
        sec.end_time = later[0] if later else media_end

    total_detected = sum(s.detected_questions for s in sections)
    ok = (total_detected == template.total_questions
          and all(q.status == "detected" and not q.needs_review for s in sections for q in s.questions)
          and not any(a.code in _BLOCKING for a in anomalies))
    return StructureResult(template_code=template.code, status="ready" if ok else "needs_review",
                           total_expected=template.total_questions, total_detected=total_detected,
                           sections=sections, anomalies=anomalies)


# Anomali yang membuat materi wajib ditinjau walaupun semua soal terdeteksi
_BLOCKING = {"empty_transcript", "mondai_out_of_order", "question_outside_template", "mondai_skipped",
             "question_skipped", "mondai_inferred"}
