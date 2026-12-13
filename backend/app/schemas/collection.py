import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.models.enums import CollectionSource, CollectionStatus, ContentOrigin, StudyCardKind
from app.schemas.study_cards import CardOut

Kind = Literal["vocabulary", "kanji"]


class IdentifyIn(BaseModel):
    text: str = Field(min_length=1, max_length=64)
    context: str | None = Field(default=None, max_length=1000)


class KanjiChip(BaseModel):
    character: str
    meaning_en: str | None = None
    jlpt: int | None = None
    in_reference: bool


class IdentifyOut(BaseModel):
    text: str  # teks seleksi yang sudah dibersihkan (spasi dan tanda baca di tepi dibuang)
    selection_type: Literal["kanji", "word", "compound", "inflected", "expression", "phrase", "kana", "unknown"]
    recommended: Kind | None
    options: list[Kind]
    confident: bool
    lemma: str
    reading: str
    pos: str | None
    pos_label: str | None
    in_dictionary: bool
    kanji: list[KanjiChip]
    reason_id: str


class PreviewIn(BaseModel):
    kind: Kind
    text: str = Field(min_length=1, max_length=64, description="Teks seleksi asli")
    term: str | None = Field(default=None, max_length=64, description="Kanji yang dipilih / bentuk kamus. Default dari identifikasi")
    reading: str | None = Field(default=None, max_length=128)
    context: str | None = Field(default=None, max_length=1000)
    question_id: uuid.UUID | None = None


class Radical(BaseModel):
    number: int
    character: str | None = None
    name_en: str | None = None


class DictionaryInfo(BaseModel):
    """Data dari kamus terbuka. found=False berarti kamus tidak punya entri ini."""
    found: bool
    source: str
    readings: list[str] = []
    other_readings: list[dict] = []  # homograf: tulisan sama, bacaan/arti lain (tidak digabung)
    meanings_en: list[str] = []
    pos: list[str] = []
    pos_label: str | None = None
    jlpt: int | None = None  # perkiraan
    onyomi: list[str] = []
    kunyomi: list[str] = []
    strokes: int | None = None
    grade: int | None = None
    frequency: int | None = None
    radical: Radical | None = None
    common_words: list[dict] = []
    attribution: str = ""


class ContextOut(BaseModel):
    id: uuid.UUID
    selected_text: str
    sentence: str | None
    sentence_reading: str | None
    translation_id: str | None
    translation_origin: ContentOrigin | None
    source_module: CollectionSource
    source_label: str | None
    question_id: uuid.UUID | None
    document_id: uuid.UUID | None
    note: str | None
    created_at: datetime


class Duplicate(BaseModel):
    card: CardOut
    same_context: bool  # kalimat dan sumber yang sama sudah tersimpan


class PreviewOut(BaseModel):
    kind: Kind
    selected_text: str
    term: str
    reading: str
    romaji: str | None
    dictionary: DictionaryInfo
    sentence: str | None
    sentence_reading: str | None  # analisis morfologi, bisa keliru
    duplicate: Duplicate | None


class EnrichIn(BaseModel):
    kind: Kind
    term: str = Field(min_length=1, max_length=64)
    reading: str = Field(default="", max_length=128)
    context: str | None = Field(default=None, max_length=1000)


class WordMeaning(BaseModel):
    word: str
    meaning_id: str


class Example(BaseModel):
    ja: str = Field(max_length=400)
    id: str = Field(default="", max_length=600)


class EnrichOut(BaseModel):
    meaning_id: str
    context_meaning_id: str
    sentence_translation_id: str
    usage_id: str
    examples: list[Example]
    collocations: list[WordMeaning]
    synonyms: list[WordMeaning]
    antonyms: list[WordMeaning]
    reading_guess: str
    pos_guess: str
    uncertain: list[str]
    llm_model: str | None = None


class ContextIn(BaseModel):
    selected_text: str = Field(min_length=1, max_length=64)
    sentence: str | None = Field(default=None, max_length=1000)
    sentence_reading: str | None = Field(default=None, max_length=2000)
    translation_id: str | None = Field(default=None, max_length=2000)
    translation_from_ai: bool = False
    source_module: CollectionSource = CollectionSource.OTHER
    source_label: str | None = Field(default=None, max_length=200)
    question_id: uuid.UUID | None = None
    document_id: uuid.UUID | None = None
    note: str | None = Field(default=None, max_length=2000)


FieldOrigin = Literal["dictionary", "ai", "user", "analyzer"]


class SaveIn(BaseModel):
    kind: Kind
    action: Literal["create", "update", "add_example", "add_context"] = "create"
    term: str = Field(min_length=1, max_length=64)
    reading: str = Field(default="", max_length=128)
    meaning_id: str = Field(min_length=1, max_length=2000)
    meaning_en: str = Field(default="", max_length=1000)
    pos: str = Field(default="", max_length=40)
    jlpt: int | None = Field(default=None, ge=1, le=5)
    romaji: str = Field(default="", max_length=128)
    onyomi: list[str] = Field(default_factory=list, max_length=20)
    kunyomi: list[str] = Field(default_factory=list, max_length=30)
    usage_id: str = Field(default="", max_length=2000)
    context_meaning_id: str = Field(default="", max_length=2000)
    examples: list[Example] = Field(default_factory=list, max_length=10)
    collocations: list[WordMeaning] = Field(default_factory=list, max_length=10)
    synonyms: list[WordMeaning] = Field(default_factory=list, max_length=10)
    antonyms: list[WordMeaning] = Field(default_factory=list, max_length=10)
    field_origin: dict[str, FieldOrigin] = Field(default_factory=dict, description="Asal tiap field: kamus, AI, atau user")
    note: str | None = Field(default=None, max_length=2000)
    tags: list[str] = Field(default_factory=list, max_length=20)
    status: CollectionStatus = CollectionStatus.NEW
    bookmarked: bool = False
    difficulty: int | None = Field(default=None, ge=1, le=5)
    verified: bool = False  # user menyatakan sudah mengecek semua isi
    context: ContextIn | None = None


class SaveOut(BaseModel):
    card: CardOut
    created: bool
    action: str
    context_added: bool
    library_url: str


class RecentItem(BaseModel):
    card: CardOut
    last_context: ContextOut | None


class RecentList(BaseModel):
    items: list[RecentItem]


class CardCollection(BaseModel):
    """Isi koleksi user untuk satu kata/kanji, dipakai di halaman Library."""
    card: CardOut
    contexts: list[ContextOut]


__all__ = ["StudyCardKind"]


class QuickSaveIn(BaseModel):
    """Simpan cepat dari seleksi teks (tanpa AI). Duplikat tidak diubah."""
    text: str = Field(min_length=1, max_length=64)
    kind: Kind | None = None  # None = otomatis (satu kanji -> kanji, selain itu kosakata)
    context: ContextIn | None = None


class QuickSaveOut(BaseModel):
    status: Literal["saved", "exists"]
    notice: str  # 保存済み atau 言葉あり
    card: CardOut
    library_url: str
