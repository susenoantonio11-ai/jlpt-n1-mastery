import uuid

from pydantic import BaseModel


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


class VocabList(BaseModel):
    items: list[VocabEntry]
    total: int


class VocabDetail(VocabEntry):
    questions: list[LibQuestion]
    audios: list[LibAudio]


class KanjiEntry(BaseModel):
    character: str
    onyomi: list[str]
    kunyomi: list[str]
    meaning_id: str | None
    question_count: int
    card_id: uuid.UUID | None = None
    origin: str | None  # None bila belum ada info (baru terdeteksi di teks soal)


class KanjiList(BaseModel):
    items: list[KanjiEntry]
    total: int
    with_info: int


class KanjiDetail(KanjiEntry):
    words: list[str]
    vocabulary: list[VocabEntry]
    questions: list[LibQuestion]
