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
# Nomor soal dalam kotak/kurung siku, seperti di lembar resmi: [24]もはや, ［25］ はなはだしい, 【26】…
# Teks boleh menempel langsung ke nomor karena kurung penutup sudah jelas memisahkannya.
BRACKET_Q = re.compile(r"^[\s　]*[\[［【〔][\s　]*(\d{1,3})[\s　]*[\]］】〕][\s　]*(.+)$")
# Kotak nomor yang kurungnya hilang saat OCR: "25はなはだしい" (angka menempel ke kata pendek). Hanya dianggap soal
# bila baris berikutnya adalah pilihan nomor 1, supaya kalimat biasa yang diawali angka tidak ikut terpecah.
GLUED_Q = re.compile(r"^[\s　]*(\d{1,3})([぀-ヿ㐀-鿿][぀-ヿ㐀-鿿ー々]{0,11})[\s　]*$")
# Hasil OCR sering menghilangkan spasi/titik setelah nomor pilihan ("1現代の…", "3大人より…"). Versi longgar ini hanya
# dipakai di dalam soal yang sedang terbuka dan bila nomornya pas dengan urutan (1, 2, 3, 4).
LOOSE_OPT = re.compile(r"^[\s　]*[\(（]?([1-4]|[①-④])[\)）\.．、:：]?[\s　]*(?![0-9\s　年月日時分人回個本枚歳％%つ])(.+)$")
LOOSE_SPLIT = re.compile(r"(?:^|(?<=[\s　぀-ヿ㐀-鿿ー々。、」）)]))[\(（]?([1-4]|[①-④])[\)）\.．、:：]?[\s　]*(?=[^\s　0-9])")
# Baris yang bukan isi: penanda halaman dan nomor halaman cetak ("/ 2 /", "- 3 -")
NOISE = re.compile(r"^(?:\[\[HALAMAN \d+\]\]|[\s　]*[/／\-－][\s　]*\d{1,3}[\s　]*[/／\-－][\s　]*)$")
LABEL = re.compile(r"^[\s　]*(?:読解|文法|聴解|言語知識.{0,12}|文字[・·]語彙|問題用紙|解答用紙)[\s　]*$")
EXAMPLE = re.compile(r"^[\s　]*[\(（](?:問題例|解答の仕方|例)[\)）]")
# Kotak nomor soal yang hilang/terbaca salah: "24もはや", "6宿題が…". Diterima sebagai soal hanya bila diikuti pilihan.
GLUED_ANY = re.compile(r"^[\s　]*[\(（]?(\d{1,3})(?![0-9年月日時分人回個本枚歳％%])[\)）\.．、:：]?[\s　]*([^\s　0-9\)）\.．、:：].*)$")
OPT_LINE = re.compile(rf"^[\s　]*[\(（]?({MARK})[\)）\.．、:：]?[\s　]+(.+)$")
SENT_END = ("。", "．", ".", "？", "?", "！", "!", "」", "）", ")")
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


def _split_options(line: str, orig: str | None = None, loose: bool = False) -> list[str] | None:
    """Pilihan dalam satu baris: penanda harus berurutan 1,2,3,(4)... Teks diambil dari baris asli.
    loose=True: penanda boleh menempel ke teks ("3大人より"), tapi wajib tepat empat penanda 1-4 berurutan."""
    strict = _split_with(OPT_SPLIT, line, orig)
    if not loose or (strict and len(strict) >= 4):
        return strict
    lz = _split_with(LOOSE_SPLIT, line, orig)
    if lz and len(lz) == 4 and (not strict or len(lz) > len(strict)):
        return lz
    return strict


def _split_with(rx: re.Pattern, line: str, orig: str | None, start: int = 1, min_marks: int = 2) -> list[str] | None:
    orig = orig if orig is not None else line
    ms = list(rx.finditer(line))
    if len(ms) < min_marks or line[: ms[0].start()].strip():
        return None
    marks = [_pos(m.group(1)) for m in ms]
    if marks != list(range(start, start + len(marks))):
        return None
    texts = [orig[m.end(): (ms[k + 1].start() if k + 1 < len(ms) else len(orig))].strip() for k, m in enumerate(ms)]
    if any(not t for t in texts):
        return None
    return texts


def _line_options(line: str, orig: str, start: int) -> list[str] | None:
    """Pilihan bernomor start, start+1, … yang ada di satu baris (1 baris = 1, 2, atau 4 pilihan; tata letak 2x2).
    Urutan cara baca: penanda+spasi, penanda menempel ke teks, lalu token berspasi yang huruf pertamanya penanda
    ("112月受付分…" = pilihan 1 "12月受付分…", hanya bila semua token cocok berurutan)."""
    strict = _split_with(OPT_SPLIT, line, orig, start, 1)
    loose = _split_with(LOOSE_SPLIT, line, orig, start, 1)
    if loose and len(loose) == 1 and not LOOSE_OPT.match(line):
        loose = None   # satu penanda longgar saja harus lolos LOOSE_OPT (bukan "3人で…")
    if strict and (not loose or len(strict) >= len(loose)):
        return strict
    if loose:
        return loose
    toks = [t for t in re.split(r"[\s　]+", orig.strip()) if t]
    ntoks = [_norm(t) for t in toks]
    if toks and all(len(t) > 1 and t[0] == str(start + k) and start + k <= 4 for k, t in enumerate(ntoks)):
        return [t[1:] for t in toks]
    return None


def _next_nonblank(lines: list[str], i: int) -> int:
    k = i + 1
    while k < len(lines) and (not lines[k].strip() or NOISE.match(lines[k])):
        k += 1
    return k


def _opens_options(lines: list[str], k: int) -> bool:
    """Baris k memulai pilihan: empat pilihan dalam satu baris, dua pilihan (tata letak 2x2), atau pilihan 1 per baris
    yang disusul pilihan 2 (supaya kalimat biasa yang diawali angka "1" tidak dianggap pilihan)."""
    if k >= len(lines):
        return False
    got = _line_options(lines[k], lines[k], 1)
    if not got:
        return False
    if len(got) >= 2:
        return True
    k2 = _next_nonblank(lines, k)
    hops = 0
    while k2 < len(lines) and hops < 2 and not _line_options(lines[k2], lines[k2], 2) and not _is_boundary(lines[k2]):
        k2 = _next_nonblank(lines, k2)   # pilihan 1 yang terpotong ke baris berikutnya
        hops += 1
    return k2 < len(lines) and bool(_line_options(lines[k2], lines[k2], 2))


class _Num:
    """Hasil cocok nomor soal dengan nomor yang sudah dinormalisasi (mis. kotak 3 yang terbaca "③")."""
    def __init__(self, m: re.Match, number: str):
        self._m, self._n = m, number

    def group(self, k: int) -> str:
        return self._n if k == 1 else self._m.group(k)

    def start(self, k: int) -> int:
        return self._m.start(k)


CIRCLED_Q = re.compile(r"^[\s　]*([①-⑳])[\s　]*(.+)$")


def _glued_q(lines: list[str], i: int, expected: int | None = None):
    """Nomor kotak yang kurungnya hilang atau terbaca sebagai angka bulat: "25はなはだしい", "6宿題が…", "③この地域…",
    "3810年ぶりに…" (= soal 38). Hanya dianggap soal bila pilihan menyusul (setelah paling banyak 3 baris lanjutan)."""
    cm = CIRCLED_Q.match(lines[i])
    m = cm or GLUED_Q.match(lines[i]) or GLUED_ANY.match(lines[i])
    if not m and expected is not None:
        m = re.match(rf"^[\s　]*({expected})[\s　]*(.+)$", lines[i])
    if not m or not JP.search(m.group(2)) or _split_options(lines[i], loose=True):
        return None
    number = str(ord(cm.group(1)) - 0x245F) if cm else m.group(1)
    if int(number) == 0:
        return None
    if cm and len(m.group(2).strip()) < 6:
        return None   # "① なしには" = pilihan per baris, bukan soal
    k = _next_nonblank(lines, i)
    for _ in range(4):
        if _opens_options(lines, k):
            return _Num(m, number)
        if k >= len(lines) or _is_boundary(lines[k]) or OPT_LINE.match(lines[k]) or LOOSE_OPT.match(lines[k]) \
                or GLUED_ANY.match(lines[k]) or CIRCLED_Q.match(lines[k]) or EXAMPLE.match(lines[k]):
            return None
        k = _next_nonblank(lines, k)
    return None


def _heading_q(lines: list[str], i: int) -> bool:
    """Baris judul 用法 yang nomornya tidak terbaca sama sekali (mis. kotak 21 terbaca "四"): kata pendek tanpa
    tanda titik, langsung diikuti pilihan 1-4 berupa kalimat."""
    t = lines[i].strip()
    if not t or not JP.search(t) or _qstart(t) or _is_boundary(t) or LOOSE_OPT.match(t) or SECTION.match(t) \
            or KEY_HEADER.match(t) or ANSWER_INLINE.search(t) or "選びなさい" in t or CIRCLED_Q.match(t) \
            or LABEL.match(t):
        return False
    k = _next_nonblank(lines, i)
    if len(t) <= 12 and not t.endswith(SENT_END) and "。" not in t:
        return _opens_options(lines, k)          # judul 用法: kata pendek + pilihan kalimat
    # kalimat soal yang kotak nomornya hilang total: kalimat tanya/pernyataan utuh yang langsung diikuti pilihan
    return 8 <= len(t) <= 200 and t.endswith(("。", "か", "？", "?", "）", ")")) and _opens_options(lines, k)


def _qstart(line: str) -> re.Match | None:
    """Baris pembuka soal: nomor berkurung siku ([24]…) atau nomor biasa diikuti spasi (24　…)."""
    return BRACKET_Q.match(line) or QNUM.match(line)


def _is_boundary(line: str, lines: list[str] | None = None, i: int | None = None) -> bool:
    """Baris yang pasti menutup soal sebelumnya: nomor soal baru, header 問題N, atau penanda halaman."""
    if BRACKET_Q.match(line) or SECTION.match(line) or LISTEN_Q.match(line) or LISTEN_SUB.match(line):
        return True
    return lines is not None and i is not None and _glued_q(lines, i) is not None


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
    if "右のページ" in p or "情報" in p and "答え" in p:
        return Category.READING, "info_retrieval"
    if "文章" in p and "読んで" in p:
        return Category.READING, "comprehension"
    if re.search(r"[（(][\s　]*[)）]", stem) or (any(c in stem for c in "（(") and any(c in stem for c in ")）")):
        return Category.GRAMMAR, "fill_blank"
    return Category.VOCABULARY, None


def _collect_options(lines: list[str], raw: list[str], j: int, collected: list[str]) -> tuple[list[str], int]:
    """Pilihan mulai baris j: satu baris berisi 4 pilihan, 2 baris x 2 pilihan, atau 1 pilihan per baris (boleh
    terpotong). Berhenti di soal berikutnya, header 問題N, atau baris yang bukan pilihan."""
    collected = list(collected)
    k = j
    while k < len(lines) and len(collected) < 6:
        if NOISE.match(lines[k]) or (not lines[k].strip() and collected and len(collected) < 4
                                     and k + 1 < len(lines) and lines[k + 1].strip()):
            k += 1
            continue
        if not lines[k].strip():
            break
        got = _line_options(lines[k], raw[k], len(collected) + 1)
        if BRACKET_Q.match(lines[k]) or SECTION.match(lines[k]) or LISTEN_Q.match(lines[k]) \
                or LISTEN_SUB.match(lines[k]) or (not got and (
                _is_boundary(lines[k], lines, k) or (len(collected) >= 2 and _heading_q(lines, k)))):
            break   # soal berikutnya / 問題N tidak boleh ikut menjadi pilihan
        if got:
            collected += got
            k += 1
            continue
        # Pilihan kalimat panjang yang terpotong ke baris berikutnya (format 用法)
        # Hanya untuk pilihan berupa kalimat (>= 8 huruf) yang belum berakhir tanda titik, dan bukan
        # baris kunci/header: pilihan kata pendek seperti "をよそに" tidak pernah disambung.
        if collected and not QNUM.match(lines[k]) and not GLUED_ANY.match(lines[k]) and not LABEL.match(lines[k]) \
                and len(collected[-1]) >= 8 and not collected[-1].endswith(SENT_END) \
                and not ANSWER_INLINE.search(lines[k]) and not KEY_HEADER.match(lines[k]) \
                and not re.match(r"^[\s　]*[【〔\[［(（]", lines[k]):
            collected[-1] += raw[k].strip()
            k += 1
            continue
        break
    return collected, k


LISTEN_Q = re.compile(r"^[\s　]*(\d{1,2})[\s　]*番[\s　]*$")
LISTEN_SUB = re.compile(r"^[\s　]*質問[\s　]*(\d)[\s　]*$")
LISTEN_TYPES = {"問題1": "listening_task", "問題2": "listening_point", "問題3": "listening_summary",
                "問題4": "quick_response", "問題5": "integrated"}
CLOZE_Q = re.compile(r"^[\s　]*[\(（]?(\d{1,3})[\)）]?[\s　]+(.+)$")


def extract(text: str, page: int | None = None) -> ExtractionResult:
    return extract_with_state(text, page)[0]


CARRY_MAX_LINES = 12


def extract_with_state(text: str, page: int | None = None, state: dict | None = None) -> tuple[ExtractionResult, dict]:
    """Seperti extract(), tapi membawa konteks antarhalaman: section/instruksi aktif, nomor soal terakhir, mode 聴解,
    dan baris soal yang belum selesai di bawah halaman sebelumnya (soal lintas halaman). Unit OCR diproses per
    halaman, jadi tanpa ini soal yang pilihannya ada di halaman berikutnya hilang dan nomor kotak tidak bisa dikoreksi.
    State berupa dict JSON biasa (disimpan di unit JSONB job)."""
    st = dict(state or {})
    carry = st.get("carry") or []
    if carry:
        head = [f"[[HALAMAN {st.get('carry_page')}]]"] if st.get("carry_page") else []
        mark = [f"[[HALAMAN {page}]]"] if page else []
        text = "\n".join(head + carry + mark) + "\n" + text
    tagged = [ln.rstrip() for ln in text.splitlines()]
    raw = [ul.plain(ln) for ln in tagged]   # teks polos: dipakai untuk pencocokan pola, pilihan, instruksi
    lines = [_norm(ln) for ln in raw]
    page_of: list[int | None] = []   # halaman asal tiap baris, supaya soal lintas halaman tetap tercatat benar
    _pg = page
    for ln in lines:
        pm0 = re.match(r"^\[\[HALAMAN (\d+)\]\]$", ln.strip())
        _pg = int(pm0.group(1)) if pm0 else _pg
        page_of.append(_pg)
    questions: list[DetectedQuestion] = []
    answer_key: list[AnswerKeyEntry] = []
    section: str | None = st.get("section")
    prompt: str | None = st.get("prompt")
    current_page = page
    in_key = False
    last_num: int | None = st.get("last_num")
    in_example = False   # blok (問題例)/(解答の仕方): contoh resmi, bukan soal
    prompt_line: int | None = None
    listening = bool(st.get("listening"))    # setelah label 聴解: penomoran "N番"
    listen_no: str | None = st.get("listen_no")
    pending: int | None = None   # baris awal soal yang belum menemukan pilihannya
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
            prompt_line = i
            i += 1
            continue
        if ("選びなさい" in line or "選んでください" in line) and not _qstart(line):
            # baris pendek "選びなさい。" = sambungan instruksi 問題N yang terpotong, bukan instruksi baru
            follows = prompt_line is not None and all(not lines[x].strip() for x in range(prompt_line + 1, i))
            prompt = (prompt or "") + raw[i].strip() if prompt and (follows or len(line.strip()) <= 15) \
                else raw[i].strip()
            prompt_line = i
            i += 1
            continue

        if NOISE.match(line):
            i += 1
            continue
        if EXAMPLE.match(line):
            in_example = True
            i += 1
            continue
        if re.match(r"^[\s　]*聴解[\s　]*$", line):
            listening, last_num, listen_no = True, None, None
            i += 1
            continue
        if listening:
            # 聴解: soal ditandai "N番" (dan "質問1/2" untuk soal terpadu), pilihannya tercetak di bawahnya
            lm, sm2 = LISTEN_Q.match(line), LISTEN_SUB.match(line)
            if lm:
                listen_no = lm.group(1)
            if lm or sm2:
                opts, k = _collect_options(lines, raw, i + 1, [])
                if len(opts) >= 2:
                    number = f"{listen_no}番" + (f" 質問{sm2.group(1)}" if sm2 else "")
                    questions.append(RuleQuestion(
                        number=number, section=section, page=page_of[i], category=Category.LISTENING,
                        question_type=LISTEN_TYPES.get(section or "", "listening_task"), prompt_ja=prompt,
                        stem_ja=number, target_text=None, options=opts,
                        answer=DetectedAnswer(position=None, source="none"), confidence=0.45,
                        uncertain_spans=["teks soal 聴解 ada di audio; hubungkan dengan transkrip"],
                        underlined_spans=[], line_no=i))
                    i = k
                    continue
        cz = CLOZE_Q.match(line) if not listening else None
        if cz and int(cz.group(1)) > 4 and not in_example:
            first = _line_options(cz.group(2), raw[i][cz.start(2):], 1)
            if first and (len(first) >= 2 or _opens_options(lines, i) is False):
                # Soal rumpang wacana (文章の文法): "41 1 私の 2 そんな彼女の …", tanpa stem selain nomor rumpang
                opts, k = _collect_options(lines, raw, i + 1, first)
                if len(opts) >= 2:
                    number = cz.group(1)
                    cat, qtype = Category.GRAMMAR, "text_grammar"
                    questions.append(RuleQuestion(
                        number=number, section=section, page=page_of[i], category=cat, question_type=qtype,
                        prompt_ja=prompt, stem_ja=f"（{number}）", target_text=None, options=opts,
                        answer=DetectedAnswer(position=None, source="none"),
                        confidence=0.5 if len(opts) == 4 else 0.35, uncertain_spans=[], underlined_spans=[],
                        line_no=i))
                    last_num = int(number)
                    i = k
                    continue
        qm = BRACKET_Q.match(line) or \
            (_glued_q(lines, i, last_num + 1 if last_num is not None else None) if not listening else None) or \
            (QNUM.match(line) if _split_options(line, loose=True) is None else None)
        if qm and in_example and not BRACKET_Q.match(line) and qm.group(1) in ("1", "2", "3", "4"):
            qm = None    # "1．正しい文はこうです。" di blok contoh
        heading = qm is None and not in_example and not listening and _heading_q(lines, i)
        if qm:
            in_example = False
        if (qm and JP.search(qm.group(2))) or heading:
            if pending is None or i > pending + CARRY_MAX_LINES:
                pending = i
            notes: list[str] = []
            if heading:
                # nomor kotak tidak terbaca: disimpulkan dari urutan, ditandai supaya diperiksa admin
                number = str(last_num + 1) if last_num is not None else None
                notes.append(f"nomor soal tidak terbaca, disimpulkan dari urutan: {number or '?'}")
                stem = tagged[i].strip()
            else:
                number = qm.group(1)
                n = int(number)
                exp = str(last_num + 1) if last_num is not None else ""
                if exp and n <= last_num and len(number) < len(exp) and (exp.endswith(number) or exp.startswith(number)):
                    # satu digit di kotak nomor hilang saat OCR ("6" setelah soal 25 = 26, "4" setelah 48 = 49)
                    notes.append(f"nomor soal terbaca '{number}', dikoreksi dari urutan menjadi {last_num + 1}")
                    number = str(last_num + 1)
                # Stem diambil dari baris bermarkup supaya garis bawah (<u>) ikut terbawa
                stem = tagged[i][ul.tagged_index(tagged[i], qm.start(2)):].strip()
            q_line = i
            j = i + 1
            # Baris lanjutan soal (tanpa penanda) digabung ke stem
            while j < len(lines) and NOISE.match(lines[j]):
                j += 1
            while j < len(lines) and lines[j].strip() and not OPT_SPLIT.match(lines[j]) and not _qstart(lines[j]) \
                    and not _is_boundary(lines[j], lines, j) and _split_options(lines[j], loose=True) is None \
                    and not _opens_options(lines, j) and len(stem) < 400:
                stem += tagged[j].strip()
                j += 1
                while j < len(lines) and NOISE.match(lines[j]):
                    j += 1
            options: list[str] | None = None
            while j < len(lines) and (not lines[j].strip() or NOISE.match(lines[j])):
                j += 1
            collected, k = _collect_options(lines, raw, j, [])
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
                if target is None and qtype == "usage" and len(stem) <= 20:
                    target = stem   # 用法: baris nomor hanya berisi kata yang diuji
                questions.append(RuleQuestion(
                    number=number, section=section, page=page_of[q_line], category=cat, question_type=qtype,
                    prompt_ja=prompt, stem_ja=stem, target_text=target, options=options, answer=answer,
                    confidence=(0.55 if len(options) == 4 else 0.4) - (0.15 if notes else 0), uncertain_spans=notes,
                    underlined_spans=[{"text": t, "start": a, "end": b, "page": page_of[q_line]} for a, b, t in spans],
                    line_no=q_line,
                ))
                if number and number.isdigit():
                    last_num = int(number)
                pending = None
                i = j
                continue
        i += 1
    new_state = {"section": section, "prompt": prompt, "last_num": last_num, "listening": listening,
                 "listen_no": listen_no}
    tail = [ln for ln in tagged[pending:] if not NOISE.match(ul.plain(ln))] if pending is not None else []
    if tail and len(tail) <= CARRY_MAX_LINES:
        new_state["carry"], new_state["carry_page"] = tail, page_of[pending]
    return ExtractionResult(questions=questions, answer_key=answer_key,
                            notes="Dideteksi dengan pola teks (tanpa AI). Periksa setiap soal." if questions else None), \
        new_state
