"""Dua tujuan transfer Question Bank yang dibaca learner:

- Media Library analytics (baca-saja): agregat dari snapshot transfer media_library (status transferred/outdated).
  Satu query, tanpa N+1. Tidak ada teks soal, pilihan, kunci, pembahasan, transkrip, atau file privat.
- Learning Materials per level + kategori: hanya materi yang ditransfer ke Learning Material (published), soal
  dihitung dan diambil dengan aturan "layak dikerjakan" mesin sesi Practice yang sama (_gradable).
"""
import uuid
from collections import Counter

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import ExamSession, LearningMaterial, Question, User
from app.models.enums import ExamKind, ExamStatus, PracticeMode
from app.models.learning_material import LearningMaterialAsset
from app.models.question_bank import QuestionBankRecord, QuestionBankTransfer
from app.schemas.question_bank import (
    CATEGORY_ORDER,
    AnalyticsResource,
    CatalogLevel,
    CatalogMaterial,
    CatalogSessionIn,
    CatalogSessionOut,
    GroupBucket,
    LearningCatalog,
    LevelBucket,
    MediaAnalytics,
)
from app.services import learning_material_service as lms
from app.services import question_bank_service as qb

LIBRARY_STUDIO = ("grammar", "kanji", "vocabulary")
MAX_SESSION_QUESTIONS = 200


def media_analytics(db: Session, *, level: int | None = None, group: str | None = None) -> MediaAnalytics:
    qb.backfill(db)
    rows = db.execute(
        select(QuestionBankTransfer, QuestionBankRecord.material_id, LearningMaterial.publish_status)
        .join(QuestionBankRecord, QuestionBankRecord.id == QuestionBankTransfer.record_id)
        .join(LearningMaterial, LearningMaterial.id == QuestionBankRecord.material_id)
        .where(QuestionBankTransfer.destination == "media_library", QuestionBankTransfer.status.in_(qb.ACTIVE),
               QuestionBankRecord.status == "saved")).all()
    lm_on = set(db.scalars(select(QuestionBankTransfer.record_id).where(
        QuestionBankTransfer.destination == "learning_material", QuestionBankTransfer.status.in_(qb.ACTIVE))))
    resources: list[AnalyticsResource] = []
    for t, material_id, pub in rows:
        s = t.snapshot or {}
        lv = s.get("jlpt_level")
        if not lv:
            continue
        counts = {c: int(n) for c, n in (s.get("category_counts") or {}).items() if n}
        resources.append(AnalyticsResource(
            record_id=t.record_id, title=s.get("title") or "", jlpt_level=lv,
            learning_groups=s.get("learning_groups") or qb.groups_of(counts), category_counts=counts,
            question_total=sum(counts.values()), source_note=s.get("source_note"),
            file_types=[s["file_type"]] if s.get("file_type") else [],
            in_learning_center=t.record_id in lm_on and pub == "published",
            material_id=material_id if (t.record_id in lm_on and pub == "published") else None,
            transferred_at=t.transferred_at))

    def in_group(r: AnalyticsResource) -> bool:
        return not group or group in r.learning_groups

    def group_count(r: AnalyticsResource) -> int:
        if not group:
            return r.question_total
        return sum(n for c, n in r.category_counts.items() if qb.GROUP_OF.get(c) == group)

    # Crossfilter: diagram level difilter kategori, diagram kategori difilter level
    by_level = []
    for lv in (1, 2, 3, 4, 5):
        rs = [r for r in resources if r.jlpt_level == lv and in_group(r)]
        by_level.append(LevelBucket(level=lv, resources=len(rs), questions=sum(group_count(r) for r in rs)))
    lv_rows = [r for r in resources if level is None or r.jlpt_level == level]
    by_group = []
    for g, cats in qb.GROUPS.items():
        rs = [r for r in lv_rows if any(r.category_counts.get(c) for c in cats)]
        by_group.append(GroupBucket(group=g, resources=len(rs),
                                    questions=sum(r.category_counts.get(c, 0) for r in rs for c in cats)))
    shown = [r for r in lv_rows if in_group(r)]
    studio: dict[str, dict[str, int]] = {k: {str(lv): 0 for lv in (1, 2, 3, 4, 5)} for k in LIBRARY_STUDIO}
    for r in resources:
        for k in LIBRARY_STUDIO:
            studio[k][str(r.jlpt_level)] += r.category_counts.get(k, 0)
    total_q = sum(group_count(r) for r in shown)
    shown.sort(key=lambda r: (r.jlpt_level, r.title.lower()))
    cats_present = {g.group for g in by_group if g.questions}
    return MediaAnalytics(
        total_resources=len(shown), total_questions=total_q,
        levels_covered=sorted({r.jlpt_level for r in resources}), categories_covered=len(cats_present),
        library_studio_total=sum(sum(v.values()) for v in studio.values()), by_level=by_level, by_group=by_group,
        library_studio=studio, resources=shown,
        last_updated=max((r.transferred_at for r in resources if r.transferred_at), default=None),
        filters={"level": level, "group": group})


# ------------------------------------------------------------------ Learning Materials (Learning Center)

def _transferred_materials(db: Session) -> list[LearningMaterial]:
    """Materi yang ditransfer ke Learning Material dan masih published (dua syarat sama-sama dicek)."""
    qb.backfill(db)
    return list(db.scalars(
        select(LearningMaterial)
        .join(QuestionBankRecord, QuestionBankRecord.material_id == LearningMaterial.id)
        .join(QuestionBankTransfer, (QuestionBankTransfer.record_id == QuestionBankRecord.id)
              & (QuestionBankTransfer.destination == "learning_material"))
        .where(QuestionBankTransfer.status.in_(qb.ACTIVE), LearningMaterial.publish_status == "published",
               QuestionBankRecord.status == "saved")))


def catalog(db: Session, user: User, level: int) -> LearningCatalog:
    mats = _transferred_materials(db)
    levels: dict[int, list] = {lv: [0, 0] for lv in (1, 2, 3, 4, 5)}
    out: list[CatalogMaterial] = []
    cats: Counter = Counter()
    if mats:
        facts = lms._Facts(db, user, mats, include_unverified=False)
        folders = lms._folders(db, user, {m.owner_id for m in mats})
        for m in mats:
            o = lms._out(m, facts, folders)
            if o is None or not o.jlpt_level:
                continue
            counts = {c: n for c, n in facts.category_counts(m, gradable=True).items() if n}
            if not counts:
                continue
            levels[o.jlpt_level][0] += 1
            levels[o.jlpt_level][1] += sum(counts.values())
            if o.jlpt_level != level:
                continue
            cats.update(counts)
            out.append(CatalogMaterial(id=m.id, title=o.title, folder_path=o.folder_path, category_counts=counts,
                                       question_total=sum(counts.values())))
    out.sort(key=lambda x: x.title.lower())
    return LearningCatalog(level=level, levels=[CatalogLevel(level=lv, materials=a, questions=b)
                                                for lv, (a, b) in levels.items()],
                           categories={c: cats.get(c, 0) for c in CATEGORY_ORDER}, materials=out)


def _filter_key(level: int, categories: list[str]) -> str:
    return f"N{level}:" + "+".join(categories)


def start_session(db: Session, user: User, body: CatalogSessionIn) -> CatalogSessionOut:
    """Start Learning dari Learning Materials: sesi mode Learning berisi soal dari materi yang ditransfer pada level
    terpilih, HANYA kategori yang dipilih. Memakai mesin sesi Practice (ExamSession) yang sama."""
    from app.services.practice_service import _gradable, _store
    key = _filter_key(body.level, body.categories)
    if not body.restart:
        cur = db.scalar(select(ExamSession).where(
            ExamSession.user_id == user.id, ExamSession.status == ExamStatus.IN_PROGRESS,
            ExamSession.config["learning_filter"]["key"].astext == key).order_by(ExamSession.started_at.desc()).limit(1))
        if cur is not None:
            return CatalogSessionOut(session_id=cur.id, resumed=True, total_questions=cur.total_questions)
    mats = _transferred_materials(db)
    facts = lms._Facts(db, user, mats, include_unverified=False) if mats else None
    folders = lms._folders(db, user, {m.owner_id for m in mats}) if mats else {}
    chosen = [m for m in mats if (o := lms._out(m, facts, folders)) is not None and o.jlpt_level == body.level]
    if not chosen:
        raise HTTPException(422, detail={"code": "no_materials", "message": "No learning material for this level yet."})
    docs, media = [], []
    for m in chosen:
        (docs if m.document_id else media).append(m.document_id or m.media_asset_id)
    for la in db.scalars(select(LearningMaterialAsset).where(LearningMaterialAsset.material_id.in_([m.id for m in chosen]))):
        (docs if la.document_id else media).append(la.document_id or la.media_asset_id)
    src = []
    if docs:
        src.append(Question.source_document_id.in_(docs))
    if media:
        src.append(Question.audio_asset_id.in_(media))
    rows = db.execute(select(Question.id, Question.category).where(
        or_(*src), Question.category.in_(body.categories), _gradable(user, False))
        .order_by(Question.source_document_id, Question.audio_start_ms.asc().nulls_last(),
                  Question.source_page.asc().nulls_last(), Question.code)).all()
    seen: set[uuid.UUID] = set()
    ordered = []
    for cat in body.categories:  # urut per kategori pilihan, lalu urutan sumber
        for qid, c in rows:
            cv = c.value if hasattr(c, "value") else str(c)
            if cv == cat and qid not in seen:
                seen.add(qid)
                ordered.append(qid)
    ids = ordered[:MAX_SESSION_QUESTIONS]
    if not ids:
        raise HTTPException(422, detail={"code": "no_questions",
                                         "message": "No question is available for the selected categories."})
    if body.restart:
        for old in db.scalars(select(ExamSession).where(
                ExamSession.user_id == user.id, ExamSession.status == ExamStatus.IN_PROGRESS,
                ExamSession.config["learning_filter"]["key"].astext == key)):
            old.status = ExamStatus.ABANDONED
    s = ExamSession(user_id=user.id, kind=ExamKind.PRACTICE, mode=PracticeMode.LEARNING, status=ExamStatus.IN_PROGRESS,
                    config={"title": f"Learning Materials N{body.level}: " + ", ".join(body.categories),
                            "learning_filter": {"key": key, "level": body.level, "categories": body.categories},
                            "filters": {"include_unverified_keys": False}, "requested": len(ids)},
                    total_questions=len(ids))
    s = _store(db, user, s, ids)
    db.flush()
    return CatalogSessionOut(session_id=s.id, resumed=False, total_questions=len(ids))
