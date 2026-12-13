"""Review flashcard SM-2 bersama untuk Kosakata & Kanji dan Master Kotoba: jadwal, status hafalan, dan log riwayat."""
import uuid
from datetime import UTC, datetime

from sqlalchemy.orm import Session

from app.models import CardReview, LearningProgress, StudyCard
from app.models.enums import CollectionStatus, LearningItemType, StudyCardKind
from app.services import srs

GRADE_Q = {"again": 1, "hard": 3, "good": 4, "easy": 5}
ITEM_TYPE = {StudyCardKind.VOCABULARY: LearningItemType.VOCABULARY, StudyCardKind.KANJI: LearningItemType.KANJI}
MASTERED_INTERVAL = 21  # hari. Interval review sepanjang ini dianggap dikuasai (konvensi kartu "matang")


def review_card(db: Session, user_id: uuid.UUID, card: StudyCard, grade: str,
                now: datetime | None = None) -> tuple[LearningProgress, bool]:
    """Terapkan SM-2 ke kartu (jadwal per jenis: item_type vocabulary/kanji), perbarui status, catat ke card_reviews.
    Return (progress, otomatis_dikuasai)."""
    now = now or datetime.now(UTC)
    q = GRADE_Q[grade]
    item_type = ITEM_TYPE[card.kind]
    before = db.get(LearningProgress, (user_id, item_type, card.id))
    interval_before = before.interval_days if before else 0
    lp = srs.apply(db, user_id, item_type, card.id, q, now)
    auto = False
    if card.status == CollectionStatus.NEW:
        card.status = CollectionStatus.LEARNING
    if grade == "again" and card.status == CollectionStatus.MASTERED:
        card.status = CollectionStatus.LEARNING
    elif lp.interval_days >= MASTERED_INTERVAL and card.status != CollectionStatus.MASTERED:
        card.status, auto = CollectionStatus.MASTERED, True
    db.add(CardReview(user_id=user_id, card_id=card.id, kind=card.kind, grade=grade, quality=q,
                      interval_before=interval_before, interval_after=lp.interval_days, ease_after=lp.ease_factor,
                      reviewed_at=now))
    return lp, auto
