import uuid
from datetime import datetime

from pydantic import BaseModel

from app.schemas.collection import CardCollection


class LibQuestion(BaseModel):
    id: uuid.UUID
    code: str
    category: str
    stem_ja: str
    folder_name: str | None = None


class LibAudio(BaseModel):
    id: uuid.UUID
    title: str


class VocabEntry(BaseModel):
    word: str
    reading: str
    meaning_id: str
    note_id: str | None = None
    question_count: int
    audio_count: int
    card_id: uuid.UUID | None = None
    origin: str  # user (kartu dicek user) | ai_generated (dari pembahasan/transkrip AI)
    status: str | None = None  # status belajar bila sudah dikoleksi (new/learning/familiar/mastered)
    pos: str | None = None  # kelas kata (JMdict atau isian user)
    jlpt: int | None = None  # perkiraan (daftar Tanos), bukan resmi


class VocabList(BaseModel):
    items: list[VocabEntry]
    total: int


class VocabDetail(VocabEntry):
    questions: list[LibQuestion]
    audios: list[LibAudio]
    meanings_en: list[str] = []  # JMdict
    pos_label: str | None = None
    collection: CardCollection | None = None


class KanjiEntry(BaseModel):
    character: str
    onyomi: list[str]
    kunyomi: list[str]
    meaning_id: str | None
    meaning_en: str | None = None  # KANJIDIC2
    jlpt: int | None = None  # perkiraan (daftar Tanos), bukan resmi
    strokes: int | None = None
    frequency: int | None = None  # peringkat 1-2500 di koran (KANJIDIC2)
    question_count: int
    card_id: uuid.UUID | None = None
    origin: str | None  # None bila belum ada info (baru terdeteksi di teks soal)
    status: str | None = None  # status belajar bila sudah dikoleksi


class KanjiList(BaseModel):
    items: list[KanjiEntry]
    total: int
    with_info: int
    attribution: str = ""


class KanjiNoteOut(BaseModel):
    """Penjelasan AI satu kanji. Selalu ditampilkan berlabel 'Dibuat AI, perlu dicek'."""
    explanation_id: str | None
    meaning_id: str | None
    examples: list[dict]  # {ja, id, tokens:[{s,r}]} furigana dari analisis morfologi lokal, bukan AI
    synonyms: list[dict]
    antonyms: list[dict]
    related_kanji: list[dict]
    tips: list[dict]
    origin: str
    llm_model: str | None
    updated_at: datetime


class KanjiDetail(KanjiEntry):
    words: list[str]
    vocabulary: list[VocabEntry]
    questions: list[LibQuestion]
    grade: int | None = None
    radical: dict | None = None  # {number, character, name_en}
    meanings_en: list[str] = []
    kunyomi_plain: list[str] = []
    common_words: list[dict] = []  # JMdict {word, reading, meaning_en}
    same_radical: list[dict] = []
    note: KanjiNoteOut | None = None
    attribution: str = ""
    has_reference: bool = False
    collection: CardCollection | None = None
