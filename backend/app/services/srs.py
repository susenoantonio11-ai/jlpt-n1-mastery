"""Spaced repetition SM-2 (Wozniak, 1990) untuk soal.

Kualitas jawaban (0-5) diturunkan dari benar/salah dan waktu menjawab, karena soal pilihan ganda tidak
punya penilaian diri seperti kartu hafalan: salah = 1, benar lambat = 3, benar = 4, benar cepat = 5.
"""
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from app.models import LearningProgress
from app.models.enums import LearningItemType

FAST_MS = 20_000
SLOW_MS = 90_000


def quality(is_correct: bool, time_spent_ms: int | None) -> int:
    if not is_correct:
        return 1
    if time_spent_ms is None:
        return 4
    if time_spent_ms <= FAST_MS:
        return 5
    return 3 if time_spent_ms >= SLOW_MS else 4


def sm2(ease: float, interval: int, reps: int, q: int) -> tuple[float, int, int]:
    """Return (ease, interval_days, repetitions) baru."""
    if q < 3:
        reps, interval = 0, 1
    else:
        reps += 1
        interval = 1 if reps == 1 else 6 if reps == 2 else max(1, round(interval * ease))
    ease = max(1.3, ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
    return round(ease, 3), interval, reps


def apply(db: Session, user_id: uuid.UUID, item_type: LearningItemType, item_id: uuid.UUID, q: int,
          now: datetime | None = None) -> LearningProgress:
    """Terapkan satu review SM-2 dengan kualitas q (0-5) ke item apa pun (soal, kosakata, kanji)."""
    now = now or datetime.now(UTC)
    lp = db.get(LearningProgress, (user_id, item_type, item_id))
    if lp is None:
        lp = LearningProgress(user_id=user_id, item_type=item_type, item_id=item_id,
                              ease_factor=2.5, interval_days=0, repetitions=0, correct_count=0, incorrect_count=0)
        db.add(lp)
    lp.ease_factor, lp.interval_days, lp.repetitions = sm2(lp.ease_factor, lp.interval_days, lp.repetitions, q)
    lp.due_at = now + timedelta(days=lp.interval_days)
    lp.last_reviewed_at = now
    if q >= 3:
        lp.correct_count += 1
    else:
        lp.incorrect_count += 1
    return lp


def record(db: Session, user_id: uuid.UUID, question_id: uuid.UUID, is_correct: bool, time_spent_ms: int | None,
           now: datetime | None = None) -> LearningProgress:
    return apply(db, user_id, LearningItemType.QUESTION, question_id, quality(is_correct, time_spent_ms), now)
