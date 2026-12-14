"""Enum domain. Disimpan sebagai VARCHAR + CHECK constraint (native_enum=False) agar migrasi
penambahan nilai tidak memerlukan ALTER TYPE."""
from enum import StrEnum

import sqlalchemy as sa


def str_enum(enum_cls: type[StrEnum], name: str) -> sa.Enum:
    return sa.Enum(
        enum_cls,
        name=name,
        native_enum=False,
        create_constraint=True,
        length=32,
        values_callable=lambda e: [m.value for m in e],
        validate_strings=True,
    )


class UserRole(StrEnum):
    LEARNER = "learner"
    ADMIN = "admin"


class Category(StrEnum):
    KANJI = "kanji"
    VOCABULARY = "vocabulary"
    GRAMMAR = "grammar"
    READING = "reading"
    LISTENING = "listening"


class SourceType(StrEnum):
    MANUAL = "manual"
    DOCUMENT = "document"
    SEED = "seed"  # data contoh untuk pengembangan


class AnswerOrigin(StrEnum):
    """Asal kunci jawaban. AI_SUGGESTED tidak boleh dianggap kunci resmi."""
    SOURCE_DOCUMENT = "source_document"
    USER_VERIFIED = "user_verified"
    AI_SUGGESTED = "ai_suggested"
    UNKNOWN = "unknown"


class VerificationStatus(StrEnum):
    UNVERIFIED = "unverified"
    NEEDS_REVIEW = "needs_review"
    VERIFIED = "verified"
    REJECTED = "rejected"


class ContentOrigin(StrEnum):
    """Asal konten pengayaan. Memisahkan konten sumber asli dari konten buatan AI."""
    SOURCE = "source"
    AI_GENERATED = "ai_generated"
    USER = "user"
    ANALYZER = "analyzer"  # mis. furigana dari analisis morfologi (SudachiPy)


class ExplanationKind(StrEnum):
    FURIGANA = "furigana"
    TRANSLATION_ID = "translation_id"
    VOCABULARY = "vocabulary"
    KANJI = "kanji"
    GRAMMAR = "grammar"
    SENTENCE_ANALYSIS = "sentence_analysis"
    CORRECT_ANSWER = "correct_answer"
    DISTRACTORS = "distractors"
    EXAM_STRATEGY = "exam_strategy"
    SIMILAR_PATTERNS = "similar_patterns"
    EXAMPLES = "examples"
    IMAGE_DESCRIPTION = "image_description"  # penjelasan isi gambar/ilustrasi soal


class DocumentStatus(StrEnum):
    UPLOADED = "uploaded"
    PROCESSING = "processing"
    PROCESSED = "processed"
    FAILED = "failed"


class JobStatus(StrEnum):
    QUEUED = "queued"
    EXTRACTING = "extracting"
    DETECTING = "detecting"
    STRUCTURING = "structuring"
    ENRICHING = "enriching"
    AWAITING_REVIEW = "awaiting_review"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class ReviewStatus(StrEnum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class PracticeMode(StrEnum):
    LEARNING = "learning"
    EXAM = "exam"
    REVIEW = "review"
    RANDOM = "random"
    BOOKMARK = "bookmark"
    MOCK = "mock"


class ExamKind(StrEnum):
    PRACTICE = "practice"
    MOCK_FULL = "mock_full"
    MOCK_LANGUAGE = "mock_language"
    MOCK_READING = "mock_reading"
    MOCK_LISTENING = "mock_listening"
    CUSTOM = "custom"


class ExamStatus(StrEnum):
    IN_PROGRESS = "in_progress"
    SUBMITTED = "submitted"
    EXPIRED = "expired"
    ABANDONED = "abandoned"


class GrammarRelationType(StrEnum):
    SIMILAR = "similar"
    CONFUSABLE = "confusable"
    CONTRAST = "contrast"
    VARIANT = "variant"


class LearningItemType(StrEnum):
    QUESTION = "question"
    GRAMMAR = "grammar"
    VOCABULARY = "vocabulary"
    KANJI = "kanji"


class PlanItemKind(StrEnum):
    GRAMMAR = "grammar"
    VOCABULARY = "vocabulary"
    KANJI = "kanji"
    READING = "reading"
    LISTENING = "listening"
    REVIEW = "review"
    MOCK_EXAM = "mock_exam"


class ChatRole(StrEnum):
    USER = "user"
    ASSISTANT = "assistant"


class MediaKind(StrEnum):
    AUDIO = "audio"
    IMAGE = "image"
    VIDEO = "video"  # sumber transkripsi (audio diekstrak worker dengan FFmpeg)


class TranscriptionStatus(StrEnum):
    """Status job transkripsi. queued -> extracting -> transcribing -> segmenting -> completed."""
    QUEUED = "queued"
    EXTRACTING = "extracting"
    TRANSCRIBING = "transcribing"
    SEGMENTING = "segmenting"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


TRANSCRIPTION_ACTIVE = (TranscriptionStatus.QUEUED, TranscriptionStatus.EXTRACTING,
                        TranscriptionStatus.TRANSCRIBING, TranscriptionStatus.SEGMENTING)


class StudyCardKind(StrEnum):
    VOCABULARY = "vocabulary"
    KANJI = "kanji"


class CollectionStatus(StrEnum):
    """Status belajar kartu koleksi (diatur user). Tidak menyatakan kebenaran isi."""
    NEW = "new"
    LEARNING = "learning"
    FAMILIAR = "familiar"
    MASTERED = "mastered"


class CollectionSource(StrEnum):
    """Modul tempat kata/kanji dikoleksi."""
    QUESTION_BANK = "question_bank"
    READING = "reading"
    IMPORT = "import"
    PRACTICE = "practice"
    TUTOR = "tutor"
    LIBRARY = "library"
    OTHER = "other"


class VocabSource(StrEnum):
    """Sumber kosakata di koleksi user. automatic = diambil dari database JLPT, manual = disimpan/diketik user."""
    MANUAL = "manual"
    AUTOMATIC = "automatic"


class GrammarLevelSource(StrEnum):
    """Asal level JLPT pola grammar. Tidak ada nilai 'official': JLPT tidak menerbitkan daftar grammar sejak 2010."""
    SEED = "seed"          # data contoh aplikasi (perkiraan penyusun)
    LIBRARY = "library"    # disamakan dengan pola yang sudah ada di library
    DOCUMENT = "document"  # dokumen sumber menyebut levelnya secara eksplisit
    AI = "ai"              # perkiraan AI dengan confidence
    USER = "user"          # ditetapkan/diubah user


class ImportTarget(StrEnum):
    QUESTIONS = "questions"
    GRAMMAR = "grammar"
