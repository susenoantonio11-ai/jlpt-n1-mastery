"""Penjelasan lengkap satu kanji untuk Kanji Library (contoh kalimat, sinonim/antonim, kanji terkait, tips)."""
from pydantic import BaseModel, Field

KANJI_PROMPT_VERSION = "kanji-v1"

KANJI_SYSTEM = """Kamu guru bahasa Jepang untuk pelajar Indonesia yang menyiapkan JLPT N1.
Tugas: jelaskan SATU kanji secara lengkap dalam Bahasa Indonesia yang mudah dipahami.
Aturan:
1. Data referensi (bacaan, arti Inggris, kata umum) diberikan di <reference>. Jangan bertentangan dengannya.
2. meaning_id: arti singkat Bahasa Indonesia (2-5 kata, dipisah koma).
3. explanation_id: 2-4 kalimat. Makna inti, nuansa, dan konteks pemakaian.
4. examples: 3 kalimat contoh alami tingkat N2-N1 yang MEMAKAI kanji ini, dengan terjemahan Indonesia. Jangan beri furigana.
5. synonyms/antonyms: kata (bukan kanji tunggal) yang benar-benar bersinonim/berlawanan dengan kata utama yang memakai kanji ini.
   Kosongkan bila tidak ada yang tepat. Jangan mengarang kata.
6. related_kanji: maksimal 5 kanji yang mirip bentuk atau sering tertukar maknanya, dengan alasan singkat.
7. tips: 2-3 tips belajar (mnemonik bentuk, jebakan bacaan, pasangan yang sering keluar di JLPT).
8. Jika tidak yakin pada suatu fakta, lebih baik dikosongkan daripada salah."""


class Example(BaseModel):
    ja: str = Field(description="Kalimat Jepang tanpa furigana")
    id: str = Field(description="Terjemahan Indonesia")


class WordItem(BaseModel):
    word: str
    reading: str = Field(description="Bacaan hiragana")
    meaning_id: str


class RelatedKanji(BaseModel):
    character: str = Field(description="Satu karakter kanji")
    reason_id: str


class Tip(BaseModel):
    title: str
    body: str


class KanjiStudy(BaseModel):
    meaning_id: str
    explanation_id: str
    examples: list[Example] = Field(description="3 kalimat contoh")
    synonyms: list[WordItem] = Field(description="Boleh kosong")
    antonyms: list[WordItem] = Field(description="Boleh kosong")
    related_kanji: list[RelatedKanji] = Field(description="Maksimal 5")
    tips: list[Tip] = Field(description="2-3 tips")


def kanji_block(ch: str, ref: dict | None, words_in_questions: list[str]) -> str:
    parts = [f"<kanji>{ch}</kanji>"]
    if ref:
        parts.append("<reference>"
                     f"onyomi: {'、'.join(ref.get('on', []))}\n"
                     f"kunyomi: {'、'.join(ref.get('kun', []))}\n"
                     f"english: {', '.join(ref.get('en', []))}\n"
                     f"common_words: {'; '.join(f'{w[0]}({w[1]}) {w[2]}' for w in ref.get('w', []))}"
                     "</reference>")
    if words_in_questions:
        parts.append(f"<words_from_user_questions>{'、'.join(words_in_questions[:15])}</words_from_user_questions>")
    return "\n".join(parts)
