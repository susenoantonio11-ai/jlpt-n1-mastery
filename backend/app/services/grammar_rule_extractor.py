"""Deteksi pola grammar dari teks tanpa AI (mode tanpa AI dan provider mock untuk test).

Aturan sederhana untuk materi yang rapi:
- Baris yang diawali ～/〜/~ (boleh didahului nomor atau bullet) = pola grammar. Teks setelah pemisah
  (：, :, -, =, spasi) dianggap arti dari dokumen.
- Baris berlabel 単語/語彙/kosakata/vocab = kosakata, 漢字/kanji = kanji. Diabaikan.
- Kalimat Jepang yang diakhiri 。 (atau berlabel 例/例文) setelah sebuah pola = contoh pola itu.
  Terjemahan dalam kurung di akhir kalimat ikut dicatat.
- Judul yang menyebut level (mis. "N2 文法", "JLPT N3") = level eksplisit dokumen untuk pola di bawahnya.
Hasil wajib direview user: mode ini tidak memahami makna.
"""
import re

from app.ai.grammar_study import FoundPattern, GrammarExtraction, IgnoredItem, SourceExample

JP = re.compile(r"[぀-ヿ㐀-鿿]")
KANJI = re.compile(r"[々〆一-鿿㐀-䶿]")
PAGE = re.compile(r"^\[\[HALAMAN (\d+)\]\]$")
BULLET = r"^\s*(?:\d+\s*[.)．、]|[①-⑳]|[・•\-*]|\(\d+\)|（\d+）)?\s*"
PATTERN_LINE = re.compile(BULLET + r"([～〜~][^\s：:　=→]+)(?:[\s：:　=→\-–—]+(.*))?$")
LEVEL_HEAD = re.compile(r"(?:JLPT\s*)?N\s*([1-5])\b.*(?:文法|grammar|Grammar|GRAMMAR|tata\s*bahasa|レベル|level|Level)|"
                        r"(?:文法|grammar|Grammar|tata\s*bahasa|レベル|Level)\s*[:：]?\s*(?:JLPT\s*)?N\s*([1-5])\b")
VOCAB = re.compile(r"^\s*(?:単語|語彙|ことば|kosakata|vocab(?:ulary)?)\s*[:：]?", re.I)
KANJI_LABEL = re.compile(r"^\s*(?:漢字|kanji)\s*[:：]", re.I)
EXAMPLE_LABEL = re.compile(r"^\s*(?:例文|例|れい|contoh|example)\s*\d*\s*[:：)）]?\s*", re.I)
TRANSLATION_TAIL = re.compile(r"[（(]([^（）()]*[A-Za-z][^（）()]*)[）)]\s*$")
READING_TAIL = re.compile(r"[（(]([ぁ-ゖー]+)[）)]$")


def _reading(pattern: str) -> str:
    core = re.sub(r"[～〜~]", "", pattern)
    m = READING_TAIL.search(core)
    if m and KANJI.search(core[: m.start()]):
        return m.group(1)
    if not KANJI.search(core):
        return core
    from app.services import furigana
    try:
        return furigana.reading_of(core)
    except Exception:  # noqa: BLE001 - Sudachi tidak tersedia: biarkan kosong untuk diisi user
        return ""


def extract(text: str, page: int | None = None) -> GrammarExtraction:
    patterns: list[FoundPattern] = []
    ignored: list[IgnoredItem] = []
    cur: FoundPattern | None = None
    doc_level = 0
    level_evidence = ""
    section = ""
    cur_page = page or 0
    for raw in text.split("\n"):
        line = raw.strip()
        if not line:
            continue
        m = PAGE.match(line)
        if m:
            cur_page = int(m.group(1))
            continue
        lv = LEVEL_HEAD.search(line)
        if lv and not PATTERN_LINE.match(line) and len(line) <= 60:
            doc_level = int(lv.group(1) or lv.group(2))
            level_evidence = line
            section = line
            if len(ignored) < 15:
                ignored.append(IgnoredItem(text=line[:80], kind="heading"))
            cur = None
            continue
        if VOCAB.match(line):
            if len(ignored) < 15:
                ignored.append(IgnoredItem(text=line[:80], kind="vocabulary"))
            continue
        if KANJI_LABEL.match(line):
            if len(ignored) < 15:
                ignored.append(IgnoredItem(text=line[:80], kind="kanji"))
            continue
        m = PATTERN_LINE.match(line)
        if m:
            pat = m.group(1)
            rest = (m.group(2) or "").strip()
            reading = _reading(pat)
            pat = READING_TAIL.sub("", pat) if READING_TAIL.search(pat) and KANJI.search(pat) else pat
            cur = FoundPattern(
                pattern=pat, reading=reading, meaning_source=rest, explanation_source="", formation_source="",
                examples=[], level_in_document=doc_level, level_evidence=level_evidence if doc_level else "",
                predicted_level=0, level_confidence=0.0, confidence=0.8, page=cur_page, section=section[:200],
            )
            patterns.append(cur)
            continue
        is_label = EXAMPLE_LABEL.match(line)
        body = EXAMPLE_LABEL.sub("", line) if is_label else line
        if cur is not None and JP.search(body) and ("。" in body or is_label):
            tr = TRANSLATION_TAIL.search(body)
            ja = body[: tr.start()].strip() if tr else body
            cur.examples.append(SourceExample(ja=ja, translation=tr.group(1).strip() if tr else ""))
            continue
        if cur is not None and not JP.search(line):
            # Baris non-Jepang setelah pola: lanjutan arti/penjelasan dari dokumen
            if not cur.meaning_source:
                cur.meaning_source = line[:600]
            else:
                cur.explanation_source = (cur.explanation_source + " " + line).strip()[:2000]
            continue
        if JP.search(line) and len(line) <= 30 and "。" not in line:
            section = line
            if len(ignored) < 15:
                ignored.append(IgnoredItem(text=line[:80], kind="heading"))
            cur = None
    return GrammarExtraction(transcribed_text="", patterns=patterns, ignored=ignored)
