"""Screening dokumen soal JLPT (pass 2): section, bacaan N1 tanpa heading, 聴解, garis bawah, manifest halaman.

Pass 1 (sudah ada) membaca SEMUA halaman: text layer, atau OCR lokal Tesseract di AI Worker VPS untuk halaman scan,
lalu detektor pola membuat kandidat soal per halaman. Pass 2 (modul ini) berjalan sekali setelah semua halaman
selesai, dengan peta section satu dokumen penuh:

1. Manifest halaman: setiap halaman 1..page_count punya status (extracted, blank_or_noncontent, failed, skipped,
   not_processed, queued). Halaman gagal/terlewat memblokir publish sampai diproses ulang atau di-acknowledge admin.
2. Timeline section lintas halaman dari heading eksplisit (言語知識（文字・語彙）, 文法, 読解, 聴解 dan variasi OCR-nya)
   dan instruksi 大問 (問題N + kalimat perintah). Section aktif berlaku sampai batas berikutnya.
3. Deteksi bacaan (passage) dan fallback 読解 N1 tanpa heading: blok teks panjang multi-kalimat dengan bukti struktur
   (paragraf, cue seperti 筆者/本文/下線部, beberapa soal merujuk teks yang sama). Satu passage disimpan sekali di
   meta job dan dirujuk semua soalnya (passage_id).
4. Kelompok section setiap kandidat + bukti + review flags. Confidence dihitung dari bukti nyata (bukan angka tetap).
5. 聴解: soal di section listening ditandai requires_audio, nomor track tercetak dicatat. Relasi audio-soal TIDAK
   ditebak: hanya admin yang mengonfirmasi (edit kandidat), selain itu tetap Needs Review.

Tidak ada AI eksternal, tidak ada pilihan atau kunci jawaban yang dikarang. Taxonomy internal (kanji, vocabulary,
grammar, reading, listening) tetap; kanji dan vocabulary dipetakan ke grup 言語知識（文字・語彙）.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

SCREENING_VERSION = "jlpt-screening-v2"

GROUPS: tuple[str, ...] = ("moji_goi", "grammar", "reading", "listening")
GROUP_LABEL: dict[str, tuple[str, str]] = {
    "moji_goi": ("言語知識（文字・語彙）", "Vocabulary (文字・語彙)"),
    "grammar": ("文法", "Grammar (文法)"),
    "reading": ("読解", "Reading (読解)"),
    "listening": ("聴解", "Listening (聴解)"),
}
CATEGORY_GROUP = {"kanji": "moji_goi", "vocabulary": "moji_goi", "grammar": "grammar", "reading": "reading",
                  "listening": "listening"}
GROUP_DEFAULT_CATEGORY = {"moji_goi": None, "grammar": "grammar", "reading": "reading", "listening": "listening"}

# Ambang bacaan per level (karakter, kalimat). Dapat diubah lewat parameter screen(); default dikalibrasi longgar
# supaya bacaan pendek tetap butuh bukti tambahan (cue/paragraf/beberapa soal), bukan panjang saja.
READING_THRESHOLDS: dict[int, tuple[int, int]] = {1: (450, 4), 2: (400, 4), 3: (300, 3), 4: (200, 3), 5: (150, 2)}
SHORT_READING_MIN = (150, 3)   # bacaan pendek (mis. 内容理解 短文) hanya bila instruksi membaca jelas ada
LOW_OCR = 0.80

# ------------------------------------------------------------------ normalisasi dan pola

_OCR_FIX = str.maketrans({"聽": "聴", "听": "聴", "讀": "読", "语": "語", "彚": "彙", "汇": "彙", "、": "・",
                          ",": "・", "，": "・", "･": "・", "(": "（", ")": "）", "間": "問", "門": "問"})
_DECOR = re.compile(r"^(?:N[1-5]|第[0-9一二三]+(?:部|回|章)?|[■□◆◇●○【】\[\]「」『』〈〉<>・\-ー－=＝*＊#＃|｜]+)+")
_TAG = re.compile(r"</?u>")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", _TAG.sub("", s or ""))
    s = re.sub(r"\s+", "", s)
    return s.translate(_OCR_FIX)


# (grup, pola) urutan penting: heading gabungan diperiksa dulu
_HEADINGS: tuple[tuple[str, re.Pattern], ...] = (
    ("language_knowledge", re.compile(r"^言語知識（?文字・?語彙・?文法）?・?読解")),        # N1/N2: satu kertas
    ("grammar_reading", re.compile(r"^言語知識（?文法）?・?読解")),                          # N3-N5
    ("moji_goi", re.compile(r"^(?:言語知識)?（?(?:文字・?語彙|もじ・?ごい)）?(?:問題|もんだい)?$")),
    ("grammar", re.compile(r"^(?:言語知識)?（?(?:文法|ぶんぽう)）?(?:問題|もんだい)?$")),
    ("reading", re.compile(r"^(?:読解|どっかい)(?:問題|もんだい)?$")),
    ("listening", re.compile(r"^(?:聴解|ちょうかい)(?:問題|もんだい|試験|しけん)?$")),
)
_MONDAI = re.compile(r"^(?:問題|もんだい)([0-9]{1,2})(?![0-9])(.*)$")
_QLINE = re.compile(r"^[\s　]*[\(（]?([0-9０-９]{1,3})[\)）\.．、:：]?[\s　]+\S")
_OPTLINE = re.compile(r"^[\s　]*[\(（]?(?:[1-6１-６]|[①-⑥])[\)）\.．、:：]?[\s　]+\S")
_TRACK = (
    re.compile(r"(?:トラック|track|TRACK|Track|ﾄﾗｯｸ)[\s　:：\-]*([0-9]{1,3})"),
    re.compile(r"CD[\s　]*([0-9])[\s　]*[-ー－_][\s　]*([0-9]{1,3})"),
    re.compile(r"[♪🔊🎧][\s　]*([0-9]{1,3})"),
)
_READING_CUES = ("次の文章", "本文", "文章の内容", "筆者", "この文章", "下線部", "これについて", "文章全体", "次のAとB",
                 "次のページ", "右のページ")
_LISTEN_CUES = ("まず質問を聞いて", "話を聞いて", "質問を聞いて", "問題用紙に何も", "聞いてください", "会話を聞いて",
                "メモをとってもかまいません", "選択肢を聞いて")


def detect_heading(line: str) -> str | None:
    """Kode heading section dari satu baris (toleran spasi, tanda baca, kesalahan OCR umum). None bila bukan heading.
    Baris panjang/kalimat tidak dianggap heading meskipun mengandung kata 文法/読解."""
    s = _DECOR.sub("", norm(line))
    s = re.sub(r"[0-9]{1,3}$", "", s)  # nomor halaman di ujung heading
    if not s or len(s) > 24:
        return None
    for code, pat in _HEADINGS:
        if pat.search(s):
            return code
    return None


@dataclass
class PromptRule:
    group: str
    category: str | None
    qtype: str | None
    evidence: str


def classify_prompt(prompt: str | None) -> PromptRule | None:
    """Grup section dari instruksi 大問 resmi (kalimat perintah tertulis di dokumen). Bukti kuat dan spesifik."""
    p = norm(prompt or "")
    if not p:
        return None
    if any(c in p for c in (norm(x) for x in _LISTEN_CUES)):
        return PromptRule("listening", "listening", None, "listening_instruction")
    if "読み方" in p:
        return PromptRule("moji_goi", "kanji", "kanji_reading", "prompt:読み方")
    if "漢字で書" in p or "正しく書" in p:
        return PromptRule("moji_goi", "kanji", "orthography", "prompt:漢字で書く")
    if "意味が最も近い" in p or "意味がもっとも近い" in p or "言い換え" in p:
        return PromptRule("moji_goi", "vocabulary", "paraphrase", "prompt:意味が最も近い")
    if "使い方" in p:
        return PromptRule("moji_goi", "vocabulary", "usage", "prompt:使い方")
    if "★" in p:
        return PromptRule("grammar", "grammar", "sentence_order", "prompt:★")
    # 文章の文法: bacaan dipakai, tapi soalnya tata bahasa (bukan 読解)
    if "文章全体の内容を考えて" in p or ("文章を読んで" in p and "の中に入る" in p):
        return PromptRule("grammar", "grammar", "text_grammar", "prompt:文章全体の内容を考えて")
    if "AとB" in p and "文章" in p:
        return PromptRule("reading", "reading", "integrated", "prompt:AとBの文章")
    if ("ページ" in p or "情報" in p) and ("答えとして" in p or "問いに" in p):
        return PromptRule("reading", "reading", "info_retrieval", "prompt:情報検索")
    if "文章を読んで" in p or "文章を読み" in p:
        return PromptRule("reading", "reading", "comprehension", "prompt:文章を読んで")
    return None


def track_refs(text: str | None) -> list[str]:
    out: list[str] = []
    for pat in _TRACK:
        for m in pat.finditer(unicodedata.normalize("NFKC", text or "")):
            out.append("-".join(g for g in m.groups() if g))
    return list(dict.fromkeys(out))


# ------------------------------------------------------------------ manifest halaman

def page_manifest(units: list[dict], page_count: int | None, acknowledged: list[int] | None = None) -> dict:
    """Status setiap halaman 1..page_count. Halaman yang tidak dicakup unit mana pun = not_processed (mis. melebihi
    batas halaman). complete=True hanya bila tidak ada halaman gagal/terlewat/antre yang belum di-acknowledge."""
    ack = set(acknowledged or [])
    pages: dict[int, dict] = {}
    for u in units:
        st = u.get("status")
        text = (u.get("text") or "").strip()
        body = re.sub(r"\[\[HALAMAN \d+\]\]", "", text).strip()
        for p in u.get("pages") or []:
            if st == "done":
                status = "extracted" if body else "blank_or_noncontent"
                if body and u.get("ocr_status") == "needs_review":
                    status = "needs_review"   # konflik OCR yang belum terselesaikan / garis bawah tidak pasti
            elif st == "pending":
                status = "queued"
            else:
                status = st or "queued"   # failed | skipped
            pages[p] = {"page": p, "status": status, "unit": u.get("index"), "method": u.get("method"),
                        "ocr_confidence": u.get("ocr_confidence"), "error": u.get("error"),
                        "questions": u.get("questions", 0), "underline": (u.get("underline") or {}).get("count"),
                        "route": (u.get("route") or {}).get("route") or (u.get("ocr_detail") or {}).get("route"),
                        "engine": u.get("ocr_engine"),
                        "conflicts": len((u.get("ocr_detail") or {}).get("conflicts") or []),
                        "unresolved_conflicts": sum(1 for c in (u.get("ocr_detail") or {}).get("conflicts") or []
                                                    if c.get("resolution") == "needs_review"),
                        "ocr_warnings": ((u.get("ocr_detail") or {}).get("warnings") or [])[:10]}
    total = max([page_count or 0, *pages.keys()]) if (page_count or pages) else 0
    for p in range(1, total + 1):
        pages.setdefault(p, {"page": p, "status": "not_processed", "unit": None, "method": None,
                             "ocr_confidence": None, "error": "Halaman tidak diproses (melebihi batas halaman)",
                             "questions": 0, "underline": None})
    rows = [pages[p] for p in sorted(pages)]
    for r in rows:
        r["acknowledged"] = r["page"] in ack
    counts: dict[str, int] = {}
    for r in rows:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    blocking = [r["page"] for r in rows
                if r["status"] in ("failed", "skipped", "not_processed", "queued", "needs_review")
                and not r["acknowledged"]]
    low = [r["page"] for r in rows if r["status"] == "extracted" and r["ocr_confidence"] is not None
           and r["ocr_confidence"] < LOW_OCR]
    return {"page_count": total, "pages": rows, "counts": counts, "blocking_pages": blocking,
            "low_confidence_pages": low, "complete": not blocking}


# ------------------------------------------------------------------ timeline + passage

@dataclass
class Event:
    unit: int
    line: int
    page: int | None
    kind: str                       # heading | mondai | prompt | passage
    group: str | None = None
    number: str | None = None
    text: str | None = None
    data: dict = field(default_factory=dict)


def _is_question_or_option(ln: str) -> bool:
    return bool(_QLINE.match(ln) or _OPTLINE.match(ln))


def _passage_features(lines: list[str]) -> dict:
    text = "\n".join(lines)
    compact = norm(text)
    sentences = len(re.findall(r"[。！？!?]", compact))
    paragraphs = 1 + sum(1 for ln in lines[1:] if ln.startswith(("　", "  ")))
    cue_hits = [c for c in _READING_CUES if c in compact]
    return {"chars": len(compact), "sentences": sentences, "paragraphs": paragraphs, "cues": cue_hits}


def scan_units(units: list[dict]) -> list[Event]:
    """Pass 1 inventaris: heading, 大問, instruksi, dan blok teks kandidat bacaan dari seluruh halaman berurutan."""
    events: list[Event] = []
    for u in sorted(units, key=lambda x: x.get("index", 0)):
        if u.get("status") != "done" or not u.get("text"):
            continue
        page = (u.get("pages") or [None])[0]
        lines = (u.get("text") or "").splitlines()
        block: list[str] = []
        block_start = 0

        def flush(end: int):
            nonlocal block
            body = [b for b in block if b.strip()]
            if body:
                f = _passage_features(body)
                if f["chars"] >= SHORT_READING_MIN[0] and f["sentences"] >= 2:
                    events.append(Event(u["index"], block_start, page, "passage", text="\n".join(body), data=f))
            block = []

        for i, raw in enumerate(lines):
            ln = _TAG.sub("", raw).strip()
            pm = re.match(r"^\[\[HALAMAN (\d+)\]\]$", ln)
            if pm:
                flush(i)
                page = int(pm.group(1))
                continue
            if not ln:
                if block:
                    block.append("")
                continue
            h = detect_heading(ln)
            if h:
                flush(i)
                events.append(Event(u["index"], i, page, "heading", group=h, text=ln))
                continue
            mm = _MONDAI.match(norm(ln))
            if mm:
                flush(i)
                rest = mm.group(2).strip("：:")
                events.append(Event(u["index"], i, page, "mondai", number=mm.group(1), text=rest or None))
                continue
            if ("選びなさい" in ln or "選んでください" in ln or "答えなさい" in ln) and not _QLINE.match(ln):
                flush(i)
                events.append(Event(u["index"], i, page, "prompt", text=ln))
                continue
            if _is_question_or_option(ln):
                flush(i)
                continue
            if not block:
                block_start = i
            block.append(raw.rstrip())
        flush(len(lines))
    return events


def _reading_decision(level: int | None, f: dict, linked: int, prompt_rule: PromptRule | None) -> tuple[str, str]:
    """(status, alasan). status: classified | needs_review | not_reading."""
    min_chars, min_sent = READING_THRESHOLDS.get(level or 0, READING_THRESHOLDS[1])
    prompt_says_reading = prompt_rule is not None and prompt_rule.group == "reading"
    structured = f["sentences"] >= min_sent and (f["paragraphs"] >= 2 or linked >= 2 or bool(f["cues"]))
    if f["chars"] >= min_chars and structured:
        return "classified", "long_passage_structure"
    if prompt_says_reading and f["chars"] >= SHORT_READING_MIN[0] and f["sentences"] >= SHORT_READING_MIN[1]:
        return "classified", "reading_instruction_with_passage"
    if f["chars"] >= min_chars or (f["cues"] and f["chars"] >= SHORT_READING_MIN[0]):
        return "needs_review", "possible_reading_without_clear_structure"
    return "not_reading", "short_text"


# ------------------------------------------------------------------ pass 2 utama

@dataclass
class Cand:
    id: str
    unit: int
    line: int
    page: int | None
    number: str | None
    section: str | None
    category: str
    question_type: str | None
    prompt: str | None
    stem: str
    options: int
    target_text: str | None
    underlined: list[dict]
    has_answer: bool
    ocr_confidence: float | None
    base_confidence: float | None


@dataclass
class Result:
    group: str | None
    category: str
    question_type: str | None
    evidence: list[str]
    flags: list[dict]
    confidence: float
    passage_id: str | None = None
    passage_order: int | None = None     # urutan soal di dalam bacaan (1..N, dinamis)
    requires_audio: bool = False
    audio_track_refs: list[str] = field(default_factory=list)


def _flag(code: str, message: str, severity: str = "review") -> dict:
    return {"code": code, "severity": severity, "message": message}


def screen(units: list[dict], cands: list[Cand], level: int | None) -> tuple[dict[str, Result], dict]:
    """Klasifikasi seluruh kandidat dengan peta section satu dokumen. Return (hasil per kandidat, ringkasan meta)."""
    events = scan_units(units)
    order = sorted([(e.unit, e.line, 0, e) for e in events] + [(c.unit, c.line, 1, c) for c in cands],
                   key=lambda t: (t[0], t[1], t[2]))
    heading: str | None = None
    heading_combined: str | None = None
    mondai: str | None = None
    prompt: str | None = None
    open_passage: dict | None = None
    passages: list[dict] = []
    sections: list[dict] = []
    results: dict[str, Result] = {}
    pass_links: dict[str, list[str]] = {}
    cand_pages: dict[str, int | None] = {}
    mondai_since_heading = 0

    def start_section(code: str, e: Event):
        if sections and sections[-1]["end_page"] is None:
            sections[-1]["end_page"] = e.page
        ja, en = GROUP_LABEL.get(code, ({"language_knowledge": "言語知識（文字・語彙・文法）・読解",
                                         "grammar_reading": "言語知識（文法）・読解"}.get(code, code), code))
        sections.append({"code": code, "label_ja": ja, "label_en": en, "start_page": e.page, "end_page": None,
                         "evidence": "explicit_section_heading", "heading_text": e.text, "confidence": 0.95})

    for _u, _l, kind, item in order:
        if kind == 0:
            e: Event = item
            if e.kind == "heading":
                mondai_since_heading = 0
                start_section(e.group, e)
                if e.group in GROUPS:
                    heading, heading_combined = e.group, None
                else:
                    heading, heading_combined = None, e.group
                mondai, prompt, open_passage = None, None, None
            elif e.kind == "mondai":
                mondai, prompt, open_passage = e.number, e.text, None
                mondai_since_heading += 1
            elif e.kind == "prompt":
                prompt = e.text
                open_passage = None
            elif e.kind == "passage":
                if open_passage is not None and not pass_links[open_passage["id"]]:
                    # Lanjutan bacaan yang sama: belum ada soal, 大問/instruksi/heading baru, di antara dua blok
                    # (biasanya bacaan panjang N1 yang terpotong pergantian halaman). Disatukan, bukan passage baru.
                    _extend_passage(open_passage, e)
                    continue
                pid = f"P{len(passages) + 1}"
                open_passage = {"id": pid, "page": e.page, "page_end": e.page, "pages": [e.page] if e.page else [],
                                "unit": e.unit, "line": e.line, "text": e.text, "features": e.data, "mondai": mondai,
                                "prompt": prompt, "refs": [{"unit": e.unit, "line": e.line, "page": e.page}],
                                "flags": []}
                passages.append(open_passage)
                pass_links[pid] = []
            continue
        c: Cand = item
        evidence: list[str] = []
        flags: list[dict] = []
        rule = classify_prompt(c.prompt or prompt)
        group: str | None = None
        group_src: str | None = None
        category, qtype = c.category, c.question_type
        if heading:
            group, group_src = heading, "heading"
            evidence.append(f"heading:{GROUP_LABEL[heading][0]}")
        if rule:
            evidence.append(rule.evidence)
            if group and group != rule.group and mondai_since_heading >= 2:
                # Heading tercetak sebelum 大問 sebelumnya, 大問 ini punya instruksi spesifik lain (mis. 文法 lalu
                # 読解 tanpa heading baru): instruksi menang, tetapi ditandai untuk ditinjau (tidak diam-diam).
                flags.append(_flag("heading_superseded",
                                   f"Heading terakhir {GROUP_LABEL[group][0]} tercetak sebelum 大問 sebelumnya. Instruksi "
                                   f"大問 ini menunjukkan {GROUP_LABEL[rule.group][0]}, jadi dipakai. Pastikan section-nya."))
                evidence = [e for e in evidence if not e.startswith("heading:")]
                group, group_src = rule.group, "prompt"
                if rule.category:
                    category = rule.category
                if rule.qtype:
                    qtype = rule.qtype
            elif group and group != rule.group:
                flags.append(_flag("section_conflict",
                                   f"Heading {GROUP_LABEL[group][0]} bertentangan dengan instruksi soal "
                                   f"({GROUP_LABEL[rule.group][0]}). Periksa section soal ini."))
            else:
                group, group_src = rule.group, group_src or "prompt"
                if rule.category:
                    category = rule.category
                if rule.qtype:
                    qtype = rule.qtype
        if open_passage is not None and group != "listening":
            f = open_passage["features"]
            pass_links[open_passage["id"]].append(c.id)
            linked = len(pass_links[open_passage["id"]])
            status, reason = _reading_decision(level, f, linked, rule)
            if rule and rule.qtype == "text_grammar":
                open_passage["role"] = "text_grammar"
            elif status == "classified":
                open_passage["role"] = "reading"
                # Bacaan lebih baru dari instruksi 大問 sebelumnya (heading 問題N bacaan bisa tidak terbaca OCR):
                # bukti passage menang atas instruksi lama, tapi tidak atas heading eksplisit.
                from_old_prompt = group_src == "prompt" and not (c.prompt and rule and rule.group == group)
                if group in (None, "reading") or from_old_prompt:
                    if from_old_prompt and group != "reading":
                        flags.append(_flag("section_from_passage",
                                           f"Instruksi terakhir yang terbaca untuk {GROUP_LABEL[group][0]}, tetapi soal ini "
                                           "mengikuti bacaan panjang sehingga dikelompokkan ke 読解. Pastikan section-nya."))
                    group, category = "reading", "reading"
                    qtype = qtype if qtype in ("comprehension", "integrated", "info_retrieval") else "comprehension"
                    if not heading and (not rule or from_old_prompt):
                        evidence.append(f"n1_reading_fallback:{reason}" if level == 1 else f"reading_fallback:{reason}")
                    else:
                        evidence.append(f"passage:{reason}")
                elif heading and heading != "reading":
                    flags.append(_flag("section_conflict",
                                       f"Ada bacaan panjang, tetapi heading tertulis {GROUP_LABEL[heading][0]}. "
                                       "Tidak diubah otomatis, periksa section soal ini."))
            elif status == "needs_review":
                open_passage.setdefault("role", "possible_reading")
                flags.append(_flag("possible_reading", "Ada blok teks panjang sebelum soal ini tetapi strukturnya "
                                   "belum cukup untuk dipastikan sebagai 読解. Periksa dan tentukan section."))
        if group is None and heading_combined:
            evidence.append(f"heading:{heading_combined}")
        if group is None:
            group = CATEGORY_GROUP.get(category)
            evidence.append("pattern_guess")
            flags.append(_flag("section_uncertain", "Section ditebak dari pola teks saja (tanpa heading atau instruksi "
                                                    "yang dikenali). Pastikan kategorinya."))
        elif GROUP_DEFAULT_CATEGORY.get(group) and CATEGORY_GROUP.get(category) != group:
            category = GROUP_DEFAULT_CATEGORY[group]
        elif group == "moji_goi" and category not in ("kanji", "vocabulary"):
            category = "vocabulary"
            flags.append(_flag("category_uncertain", "Termasuk 文字・語彙, tetapi jenis kanji/kosakata belum pasti."))

        # garis bawah: wajib untuk soal 漢字読み/表記 dan 言い換え
        needs_underline = qtype in ("kanji_reading", "orthography", "paraphrase") or (
            c.prompt and "の言葉" in (c.prompt or "") and group == "moji_goi")
        if c.underlined:
            evidence.append("underline_detected")
        elif needs_underline:
            if c.target_text:
                flags.append(_flag("underline_unverified", "Kata target diambil dari tanda teks, bukan dari garis "
                                   "bawah pada halaman. Pastikan kata yang digarisbawahi benar."))
            else:
                flags.append(_flag("underline_missing", "Soal ini menguji kata bergaris bawah, tetapi garis bawahnya "
                                   "tidak terbaca. Isi kata yang digarisbawahi (Edit) sebelum menyimpan."))

        requires_audio = group == "listening"
        tracks = track_refs("\n".join(x for x in (c.prompt, prompt, c.stem) if x))
        if requires_audio:
            flags.append(_flag("audio_link_required", "Soal 聴解 wajib terhubung ke audio. Hubungkan audio dan rentang "
                                                      "waktunya (Edit) setelah memastikan buktinya."))
        if c.ocr_confidence is not None and c.ocr_confidence < LOW_OCR:
            flags.append(_flag("low_ocr", f"Keyakinan OCR halaman {round(c.ocr_confidence * 100)}%. Bandingkan dengan "
                                          "teks asli."))
        if c.options != 4:
            flags.append(_flag("option_count", f"Terdeteksi {c.options} pilihan (soal JLPT umumnya 4). Periksa pilihan "
                                               "yang hilang atau tergabung."))
        if not c.has_answer:
            flags.append(_flag("no_answer_key", "Kunci jawaban tidak ditemukan di dokumen. Tidak ditebak: isi dari "
                                                "sumber resmi bila tersedia.", "info"))

        seen: set[str] = set()
        flags = [f for f in flags if not (f["code"] in seen or seen.add(f["code"]))]
        # confidence dari bukti
        score = 0.35
        score += 0.15 if c.options == 4 else 0.0
        score += 0.15 if any(x.startswith(("heading:", "prompt:", "listening_instruction")) for x in evidence) else 0.0
        score += 0.10 if any(x.startswith(("n1_reading_fallback", "reading_fallback", "passage:")) for x in evidence) else 0.0
        score += 0.10 if (c.underlined or not needs_underline) else -0.10
        if c.ocr_confidence is not None:
            score += 0.15 * min(1.0, max(0.0, (c.ocr_confidence - 0.5) / 0.45))
        else:
            score += 0.15   # text layer digital
        score -= 0.10 * sum(1 for f in flags if f["code"] in ("section_conflict", "section_uncertain", "possible_reading",
                                                                 "heading_superseded", "section_from_passage"))
        conf = round(max(0.05, min(0.97, score)), 2)
        linked_pid = open_passage["id"] if open_passage is not None and group != "listening" else None
        if linked_pid is None and group == "reading" and qtype in ("comprehension", "integrated", "info_retrieval"):
            flags.append(_flag("question_without_passage", "Soal 読解 ini tidak tertaut ke bacaan mana pun. Tautkan ke "
                                                           "bacaan yang benar atau periksa batas bacaan."))
        results[c.id] = Result(group, category, qtype, evidence, flags, conf, passage_id=linked_pid,
                               passage_order=len(pass_links[linked_pid]) if linked_pid else None,
                               requires_audio=requires_audio, audio_track_refs=tracks)
        if linked_pid:
            cand_pages[c.id] = c.page

    if sections and sections[-1]["end_page"] is None:
        sections[-1]["end_page"] = max((u.get("pages") or [0])[-1] for u in units) if units else None
    # passage yang tidak punya soal tidak disimpan; teks disimpan sekali, soal merujuk id
    kept = []
    for p in passages:
        ids = pass_links.get(p["id"], [])
        if not ids:
            continue
        kept.append({"id": p["id"], "page": p["page"], "page_end": p.get("page_end") or p["page"],
                     "pages": p.get("pages") or [], "refs": p.get("refs") or [], "text": p["text"][:20000],
                     "features": p["features"], "role": p.get("role", "context"), "mondai": p["mondai"],
                     "question_ids": ids, "flags": list(p.get("flags") or [])})
    _passage_flags(kept, units, results, cand_pages)
    groups: dict[str, int] = {}
    for r in results.values():
        groups[r.group or "unclassified"] = groups.get(r.group or "unclassified", 0) + 1
    summary = {"version": SCREENING_VERSION, "sections": sections, "passages": kept, "group_counts": groups,
               "flag_counts": _flag_counts(results)}
    return results, summary


def _extend_passage(p: dict, e: Event) -> None:
    """Satukan blok lanjutan ke passage terbuka. Provenance tiap potongan disimpan (unit, baris, halaman)."""
    p["text"] = f"{p['text']}\n{e.text}"
    p["refs"].append({"unit": e.unit, "line": e.line, "page": e.page})
    if e.page and e.page not in p["pages"]:
        if p["pages"] and e.page > max(p["pages"]) + 1:
            p["flags"].append("passage_boundary_uncertain")   # loncat halaman: bisa jadi dua bacaan berbeda
        p["pages"].append(e.page)
    p["page_end"] = max([x for x in p["pages"] if x] or [p.get("page_end") or 0]) or p.get("page_end")
    f = _passage_features([ln for ln in p["text"].splitlines() if ln.strip()])
    p["features"] = f


# Kode review tingkat passage (selain flag per soal). Ambigu = Needs Review, tidak ditebak.
PASSAGE_FLAG_MESSAGES = {
    "passage_boundary_uncertain": "Batas bacaan tidak pasti (potongan teks melompati halaman atau peran bacaan belum jelas).",
    "question_grouping_uncertain": "Ada soal yang letaknya jauh dari bacaan. Pastikan soal ini memang merujuk bacaan ini.",
    "passage_text_incomplete": "Ada halaman di sekitar bacaan yang gagal/terlewat dibaca. Teks bacaan mungkin terpotong.",
    "possible_duplicate_passage": "Teks bacaan ini sangat mirip dengan bacaan lain di dokumen yang sama. Tidak digabung otomatis.",
    "question_without_passage": "Soal 読解 tidak tertaut ke bacaan mana pun.",
    "reading_section_conflict": "Soal-soal yang tertaut ke bacaan ini berada di section berbeda atau bertentangan dengan heading.",
}


def similarity(a: str, b: str) -> float:
    """Kemiripan dua teks bacaan setelah normalisasi (0..1). Dipakai bersama bukti struktur, bukan satu-satunya."""
    from difflib import SequenceMatcher
    na, nb = norm(a), norm(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    short, long_ = sorted((na, nb), key=len)
    if len(short) >= 80 and short in long_:
        return 0.95
    return SequenceMatcher(None, na[:4000], nb[:4000], autojunk=False).ratio()


def _passage_flags(kept: list[dict], units: list[dict], results: dict[str, Result],
                   cand_pages: dict[str, int | None]) -> None:
    bad_pages = {p for u in units if u.get("status") in ("failed", "skipped", "pending") for p in (u.get("pages") or [])}
    for p in kept:
        fl = set(p["flags"])
        if p.get("role") == "possible_reading":
            fl.add("passage_boundary_uncertain")
        start, end = p.get("page") or 0, p.get("page_end") or p.get("page") or 0
        qpages = [cand_pages.get(q) for q in p["question_ids"] if cand_pages.get(q)]
        if any(qp > end + 1 or qp < start for qp in qpages):
            fl.add("question_grouping_uncertain")
        if bad_pages & set(range(max(1, start - 1), max([end, *qpages]) + 1)):
            fl.add("passage_text_incomplete")
        groups = {results[q].group for q in p["question_ids"] if q in results}
        if len(groups) > 1 or any(f["code"] in ("section_conflict", "heading_superseded")
                                  for q in p["question_ids"] if q in results for f in results[q].flags):
            fl.add("reading_section_conflict")
        p["flags"] = sorted(fl)
    for i, a in enumerate(kept):
        for b in kept[i + 1:]:
            if similarity(a["text"], b["text"]) >= 0.85:
                a["flags"] = sorted(set(a["flags"]) | {"possible_duplicate_passage"})
                b["flags"] = sorted(set(b["flags"]) | {"possible_duplicate_passage"})


def _flag_counts(results: dict[str, Result]) -> dict[str, int]:
    out: dict[str, int] = {}
    for r in results.values():
        for f in r.flags:
            out[f["code"]] = out.get(f["code"], 0) + 1
    return out
