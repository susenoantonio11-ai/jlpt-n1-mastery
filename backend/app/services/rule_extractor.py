"""Deteksi soal berbasis pola (tanpa AI).

Dipakai bila AI belum dikonfigurasi atau sedang kena batas, untuk dokumen teks dengan format umum:

    1　彼は周囲の反対を押し切って、自分の信念を貫いた。
    1 つらぬいた　2 さからった　3 うらぎった　4 ことわった

atau pilihan per baris (1. / ① / （1）). Kunci jawaban dikenali dari baris seperti `正解：2`, `答え 3`,
atau bagian `解答` berisi `1-3 2-1 ...`. Hasilnya selalu diberi confidence sedang/rendah karena
heuristik ini tidak memahami isi, sehingga wajib ditinjau di layar review.
"""
import re
import unicodedata

from pydantic import Field

from app.ai.extraction import AnswerKeyEntry, DetectedAnswer, DetectedQuestion, ExtractionResult
from app.models.enums import Category
from app.services import underline as ul


class RuleQuestion(DetectedQuestion):
    """Hasil detektor pola: ditambah provenance yang tidak dikirim ke AI (garis bawah, posisi baris di halaman)."""
    underlined_spans: list[dict] = Field(default_factory=list)
    line_no: int | None = None

CIRCLED = {"①": 1, "②": 2, "③": 3, "④": 4, "⑤": 5, "⑥": 6}
MARK = r"(?:[1-6]|[①-⑥])"
OPT_SPLIT = re.compile(rf"(?:^|(?<=[\s　]))[\(（]?({MARK})[\)）\.．、:：]?[\s　]+")
QNUM = re.compile(r"^[\s　]*(?:問題?[\s　]*)?[\(（]?(\d{1,3})[\)）\.．、:：]?[\s　]+(.+)$")
ANSWER_INLINE = re.compile(r"(?:正解|答え|こたえ|解答|kunci|jawaban)[\s　:：はー\-]*[\(（]?({MARK})".replace("{MARK}", MARK))
KEY_HEADER = re.compile(r"^[\s　]*(?:【)?(?:解答|正解|答え|kunci jawaban)(?:】)?[\s　:：]*$", re.I)
KEY_PAIR = re.compile(r"(?:問)?(\d{1,3})[\s　]*[-ー－:：=．.)）][\s　]*({MARK})".replace("{MARK}", MARK))
SECTION = re.compile(r"^[\s　]*(問題[\s　]*\d+|もんだい[\s　]*\d+)")
JP = re.compile(r"[぀-ヿ㐀-鿿]")


def _norm(s: str) -> str:
    # Angka dan tanda baca full-width -> ASCII, tapi pertahankan karakter Jepang lainnya
    out = []
    for ch in s:
        if ch in CIRCLED:
            out.append(ch)
        elif "０" <= ch <= "９" or ch in "．：":
            # Pemetaan 1:1 karakter sehingga posisi di teks asli tetap sama
            out.append(unicodedata.normalize("NFKC", ch))
        else:
            out.append(ch)
    return "".join(out)


def _pos(m: str) -> int:
    return CIRCLED.get(m) or int(m)


def _split_options(line: str, orig: str | None = None) -> list[str] | None:
    """Pilihan dalam satu baris: penanda harus berurutan 1,2,3,(4)... Teks diambil dari baris asli."""
    orig = orig if orig is not None else line
    ms = list(OPT_SPLIT.finditer(line))
    if len(ms) < 2 or line[: ms[0].start()].strip():
        return None
    marks = [_pos(m.group(1)) for m in ms]
    if marks != list(range(1, len(marks) + 1)):
        return None
    texts = [orig[m.end(): (ms[k + 1].start() if k + 1 < len(ms) else len(orig))].strip() for k, m in enumerate(ms)]
    if any(not t for t in texts):
        return None
    return texts


def _guess_category(stem: str, prompt: str | None, section: str | None) -> tuple[Category, str | None]:
    p = (prompt or "") + (section or "")
    if "読み方" in p:
        return Category.KANJI, "kanji_reading"
    if "漢字" in p:
        return Category.KANJI, "orthography"
    if "意味が最も近い" in p or "言い換え" in p:
        return Category.VOCABULARY, "paraphrase"
    if "使い方" in p:
        return Category.VOCABULARY, "usage"
    if "★" in stem:
        return Category.GRAMMAR, "sentence_order"
    if "文章" in p and "読んで" in p:
        return Category.READING, "comprehension"
    if ("（" in stem and "）" in stem) or ("(" in stem and ")" in stem):
        return Category.GRAMMAR, "fill_blank"
    return Category.VOCABULARY, None


def extract(text: str, page: int | None = None) -> ExtractionResult:
    tagged = [ln.rstrip() for ln in text.splitlines()]
    raw = [ul.plain(ln) for ln in tagged]   # teks polos: dipakai untuk pencocokan pola, pilihan, instruksi
    lines = [_norm(ln) for ln in raw]
    questions: list[DetectedQuestion] = []
    answer_key: list[AnswerKeyEntry] = []
    section: str | None = None
    prompt: str | None = None
    current_page = page
    in_key = False
    i = 0
    while i < len(lines):
        line = lines[i]
        pm = re.match(r"^\[\[HALAMAN (\d+)\]\]$", line.strip())
        if pm:
            current_page = int(pm.group(1))
            i += 1
            continue
        if not line.strip():
            i += 1
            continue
        if KEY_HEADER.match(line):
            in_key = True
            i += 1
            continue
        if in_key:
            pairs = KEY_PAIR.findall(line)
            if pairs:
                answer_key += [AnswerKeyEntry(number=n, section=section, position=_pos(m)) for n, m in pairs]
                i += 1
                continue
            in_key = False
        sm = SECTION.match(line)
        if sm:
            section = re.sub(r"[\s　]", "", sm.group(1))
            rest = raw[i][sm.end():].strip(" 　:：")
            if rest.startswith("の言葉") or rest.startswith("の言葉"):
                # Rumpang ＿＿＿ di instruksi resmi (＿＿＿の言葉の…) adalah garis kosong yang hilang saat OCR
                rest = "＿＿＿" + rest
            prompt = rest or prompt
            i += 1
            continue
        if ("選びなさい" in line or "選んでください" in line) and not QNUM.match(line):
            prompt = raw[i].strip()
            i += 1
            continue

        qm = QNUM.match(line)
        if qm and JP.search(qm.group(2)) and _split_options(line) is None:
            number = qm.group(1)
            # Stem diambil dari baris bermarkup supaya garis bawah (<u>) ikut terbawa
            stem = tagged[i][ul.tagged_index(tagged[i], qm.start(2)):].strip()
            q_line = i
            j = i + 1
            # Baris lanjutan soal (tanpa penanda) digabung ke stem
            while j < len(lines) and lines[j].strip() and not OPT_SPLIT.match(lines[j]) and not QNUM.match(lines[j]) \
                    and _split_options(lines[j]) is None and len(stem) < 400:
                stem += tagged[j].strip()
                j += 1
            options: list[str] | None = None
            while j < len(lines) and not lines[j].strip():
                j += 1
            if j < len(lines):
                options = _split_options(lines[j], raw[j])
                if options:
                    j += 1
                else:
                    # Pilihan per baris: 1 xxx / 2 xxx / ...
                    collected = []
                    k = j
                    while k < len(lines):
                        m = re.match(rf"^[\s　]*[\(（]?({MARK})[\)）\.．、:：]?[\s　]+(.+)$", lines[k])
                        if not m or _pos(m.group(1)) != len(collected) + 1:
                            break
                        collected.append(raw[k][m.start(2):].strip())
                        k += 1
                    if len(collected) >= 2:
                        options, j = collected, k
            if options:
                answer = DetectedAnswer(position=None, source="none")
                if j < len(lines):
                    am = ANSWER_INLINE.search(lines[j])
                    if am:
                        pos = _pos(am.group(1))
                        if pos <= len(options):
                            answer = DetectedAnswer(position=pos, source="document", evidence=raw[j].strip()[:120])
                        j += 1
                stem, spans = ul.strip(stem)
                target = None
                if spans:
                    # garis bawah nyata dari geometri halaman: bukti terkuat untuk kata yang diuji
                    target = spans[0][2][:64]
                else:
                    tm = re.search(r"[＿_]{1,}([^＿_]{1,20})[＿_]{1,}", stem) or re.search(r"「([^」]{1,20})」", stem)
                    if tm:
                        target = tm.group(1)
                cat, qtype = _guess_category(stem, prompt, section)
                questions.append(RuleQuestion(
                    number=number, section=section, page=current_page, category=cat, question_type=qtype,
                    prompt_ja=prompt, stem_ja=stem, target_text=target, options=options, answer=answer,
                    confidence=0.55 if len(options) == 4 else 0.4, uncertain_spans=[],
                    underlined_spans=[{"text": t, "start": a, "end": b, "page": current_page} for a, b, t in spans],
                    line_no=q_line,
                ))
                i = j
                continue
        i += 1
    return ExtractionResult(questions=questions, answer_key=answer_key,
                            notes="Dideteksi dengan pola teks (tanpa AI). Periksa setiap soal." if questions else None)
