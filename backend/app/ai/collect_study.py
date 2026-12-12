"""Pengayaan AI untuk kata/kanji yang dikoleksi dari seleksi teks.

Yang dikirim ke AI hanya teks yang diseleksi, kalimat di sekitarnya, dan data kamus yang sudah ada,
bukan seluruh dokumen. Data kamus (bacaan, kelas kata, level JLPT) tidak diminta dari AI bila kamus punya datanya.
"""
from pydantic import BaseModel, Field

COLLECT_PROMPT_VERSION = "collect-v1"

COLLECT_SYSTEM = """Kamu guru bahasa Jepang untuk pelajar Indonesia yang menyiapkan JLPT N1.
Tugas: jelaskan satu kata atau satu kanji yang diseleksi pelajar dari sebuah kalimat.
Aturan:
1. Data di <dictionary> berasal dari kamus terbuka (JMdict/KANJIDIC2). Jangan bertentangan dengannya.
2. meaning_id: arti singkat Bahasa Indonesia, 1-5 frasa dipisah koma.
3. context_meaning_id: 1-2 kalimat, arti kata/kanji ini KHUSUS di kalimat <context>. Kosongkan bila tidak ada konteks.
4. sentence_translation_id: terjemahan Indonesia alami dari kalimat <context>. Kosongkan bila tidak ada konteks.
5. usage_id: 1-3 kalimat cara pakai, nuansa, dan register (formal/tulisan/lisan).
6. examples: tepat 3 kalimat contoh alami tingkat N2-N1 yang memakai kata/kanji ini, dengan terjemahan Indonesia. Tanpa furigana.
7. collocations: maksimal 5 kolokasi umum (mis. 周囲の目, 信念を貫く) dengan arti Indonesia. Untuk kanji tunggal kosongkan.
8. synonyms/antonyms: kata yang benar-benar bersinonim/berlawanan. Kosongkan bila tidak ada yang tepat.
9. Bila <dictionary> kosong, isi reading_guess (hiragana) dan pos_guess. Bila ada, kosongkan keduanya.
10. uncertain: daftar hal yang kamu tidak yakin (mis. bacaan ganda, arti jarang). Lebih baik kosong daripada mengarang."""


class Example(BaseModel):
    ja: str = Field(description="Kalimat Jepang tanpa furigana")
    id: str = Field(description="Terjemahan Indonesia")


class WordMeaning(BaseModel):
    word: str
    meaning_id: str


class CollectStudy(BaseModel):
    meaning_id: str
    context_meaning_id: str = ""
    sentence_translation_id: str = ""
    usage_id: str = ""
    examples: list[Example] = Field(description="Tepat 3 kalimat")
    collocations: list[WordMeaning] = Field(description="Maksimal 5, boleh kosong")
    synonyms: list[WordMeaning] = Field(description="Boleh kosong")
    antonyms: list[WordMeaning] = Field(description="Boleh kosong")
    reading_guess: str = ""
    pos_guess: str = ""
    uncertain: list[str] = Field(description="Boleh kosong")


def collect_block(kind: str, term: str, reading: str, dictionary: str, context: str | None) -> str:
    parts = [f"<kind>{'kanji tunggal' if kind == 'kanji' else 'kosakata'}</kind>", f"<term>{term}</term>"]
    if reading:
        parts.append(f"<reading>{reading}</reading>")
    parts.append(f"<dictionary>{dictionary}</dictionary>")
    if context:
        parts.append(f"<context>{context[:400]}</context>")
    return "\n".join(parts)
