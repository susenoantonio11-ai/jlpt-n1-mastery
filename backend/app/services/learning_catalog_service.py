"""Dua tujuan transfer Question Bank yang dibaca learner:

- Media Library analytics (baca-saja): agregat dari snapshot transfer media_library (status transferred/outdated).
  Satu query, tanpa N+1. Tidak ada teks soal, pilihan, kunci, pembahasan, transkrip, atau file privat.
- Learning Materials per level + kategori: hanya materi yang ditransfer ke Learning Material (published), soal
  dihitung dan diambil dengan aturan "layak dikerjakan" mesin sesi Practice yang sama (_gradable).
"""
import uuid
from collections import Counter

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import ExamSession, LearningMaterial, Question, User
from app.models.enums import ExamKind, ExamStatus, PracticeMode
from app.models.learning_material import LearningMaterialAsset
from app.models.question_bank import QuestionBankRecord, QuestionBankTransfer
from app.schemas.question_bank import (
    CATEGORY_ORDER,
    AnalyticsResource,
    CatalogLevel,
    CatalogCountOut,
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


NO_LEVEL = 0  # bucket "No level": record Question Bank yang belum diberi level (level tidak pernah ditebak)
LEVEL_KEYS = (1, 2, 3, 4, 5, NO_LEVEL)


def media_analytics(db: Session, *, level: int | None = None, group: str | None = None) -> MediaAnalytics:
    """Agregat Media Library dari proyeksi media_library. Proyeksi disinkron otomatis dengan Question Bank, jadi
    jumlah resource = jumlah record (file + koleksi) dan jumlah soal = total soal di Question Bank."""
    qb.backfill(db)
    qb.sync_media_library(db)
    rows = db.execute(
        select(QuestionBankTransfer, QuestionBankRecord.material_id, QuestionBankRecord.kind,
               LearningMaterial.publish_status)
        .join(QuestionBankRecord, QuestionBankRecord.id == QuestionBankTransfer.record_id)
        .outerjoin(LearningMaterial, LearningMaterial.id == QuestionBankRecord.material_id)
        .where(QuestionBankTransfer.destination == "media_library", QuestionBankTransfer.status.in_(qb.ACTIVE),
               QuestionBankRecord.status == "saved")).all()
    lm_on = set(db.scalars(select(QuestionBankTransfer.record_id).where(
        QuestionBankTransfer.destination == "learning_material", QuestionBankTransfer.status.in_(qb.ACTIVE))))
    resources: list[AnalyticsResource] = []
    for t, material_id, kind, pub in rows:
        s = t.snapshot or {}
        counts = {c: int(n) for c, n in (s.get("category_counts") or {}).items() if n}
        if not counts:
            continue
        lv = s.get("jlpt_level") or None
        open_lc = t.record_id in lm_on and (kind == "collection" and bool(lv) or
                                           (pub == "published" and material_id is not None))
        resources.append(AnalyticsResource(
            record_id=t.record_id, title=s.get("title") or "", jlpt_level=lv, kind=kind or "material",
            learning_groups=s.get("learning_groups") or qb.groups_of(counts), category_counts=counts,
            question_total=sum(counts.values()), source_note=s.get("source_note"),
            file_types=[s["file_type"]] if s.get("file_type") else [],
            in_learning_center=open_lc, material_id=material_id if open_lc else None,
            transferred_at=t.transferred_at))

    def lv_of(r: AnalyticsResource) -> int:
        return r.jlpt_level or NO_LEVEL

    def in_group(r: AnalyticsResource) -> bool:
        return not group or group in r.learning_groups

    def group_count(r: AnalyticsResource) -> int:
        if not group:
            return r.question_total
        return sum(n for c, n in r.category_counts.items() if qb.GROUP_OF.get(c) == group)

    # Crossfilter: diagram level difilter kategori, diagram kategori difilter level
    by_level = []
    for lv in LEVEL_KEYS:
        rs = [r for r in resources if lv_of(r) == lv and in_group(r)]
        by_level.append(LevelBucket(level=lv, resources=len(rs), questions=sum(group_count(r) for r in rs)))
    lv_rows = [r for r in resources if level is None or lv_of(r) == level]
    by_group = []
    for g, cats in qb.GROUPS.items():
        rs = [r for r in lv_rows if any(r.category_counts.get(c) for c in cats)]
        by_group.append(GroupBucket(group=g, resources=len(rs),
                                    questions=sum(r.category_counts.get(c, 0) for r in rs for c in cats)))
    shown = [r for r in lv_rows if in_group(r)]
    studio: dict[str, dict[str, int]] = {k: {str(lv): 0 for lv in LEVEL_KEYS} for k in LIBRARY_STUDIO}
    for r in resources:
        for k in LIBRARY_STUDIO:
            studio[k][str(lv_of(r))] += r.category_counts.get(k, 0)
    total_q = sum(group_count(r) for r in shown)
    shown.sort(key=lambda r: (r.jlpt_level or 9, r.title.lower()))
    cats_present = {g.group for g in by_group if g.questions}
    return MediaAnalytics(
        total_resources=len(shown), total_questions=total_q,
        levels_covered=sorted({r.jlpt_level for r in resources if r.jlpt_level}), categories_covered=len(cats_present),
        library_studio_total=sum(sum(v.values()) for v in studio.values()), by_level=by_level, by_group=by_group,
        library_studio=studio, resources=shown,
        unleveled_questions=sum(r.question_total for r in resources if not r.jlpt_level),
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


def _collection_counts(db: Session, user: User, rids: list, include_unverified: bool) -> dict:
    """{record_id: {kategori: jumlah soal layak dikerjakan}} untuk koleksi yang ditransfer."""
    from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
    from app.services.practice_service import _gradable
    out: dict = {}
    if not rids:
        return out
    for rid, cat, n in db.execute(
            select(QBRQ.record_id, Question.category, func.count()).join(Question, Question.id == QBRQ.question_id)
            .where(QBRQ.record_id.in_(rids), _gradable(user, include_unverified))
            .group_by(QBRQ.record_id, Question.category)):
        out.setdefault(rid, {})[cat.value if hasattr(cat, "value") else str(cat)] = n
    return out


def _collection_published_at(db: Session, rids: list) -> dict:
    if not rids:
        return {}
    return dict(db.execute(select(QuestionBankTransfer.record_id, QuestionBankTransfer.transferred_at).where(
        QuestionBankTransfer.record_id.in_(rids), QuestionBankTransfer.destination == "learning_material")).all())


def catalog(db: Session, user: User, level: int, *, q: str | None = None,
            include_unverified: bool = False) -> LearningCatalog:
    """Katalog Learning Materials per level. `q` hanya menyaring daftar materi (judul/folder/sumber); jumlah per
    level dan per kategori tetap dihitung dari semua materi supaya chip filter tidak ikut berubah saat mencari."""
    mats = _transferred_materials(db)
    levels: dict[int, list] = {lv: [0, 0] for lv in (1, 2, 3, 4, 5)}
    out: list[CatalogMaterial] = []
    cats: Counter = Counter()
    cat_mats: Counter = Counter()
    needle = " ".join((q or "").split()).lower()
    if mats:
        facts = lms._Facts(db, user, mats, include_unverified=include_unverified)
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
            cat_mats.update(counts.keys())
            hay = " ".join(x for x in (o.title, o.folder_path, o.source_note) if x).lower()
            if needle and needle not in hay:
                continue
            out.append(CatalogMaterial(
                id=m.id, title=o.title, folder_path=o.folder_path, category_counts=counts,
                question_total=sum(counts.values()), jlpt_level=o.jlpt_level, source=o.source,
                file_type=str(o.file_type), source_note=o.source_note,
                published_at=m.published_at or o.updated_at))
    colls = qb.transferred_collections(db)
    if colls:
        cc = _collection_counts(db, user, [r.id for r in colls], include_unverified)
        pub_at = _collection_published_at(db, [r.id for r in colls])
        paths = qb._paths(qb._folder_rows(db))
        for r in colls:
            counts = {c: n for c, n in cc.get(r.id, {}).items() if n}
            if not counts:
                continue
            levels[r.jlpt_level][0] += 1
            levels[r.jlpt_level][1] += sum(counts.values())
            if r.jlpt_level != level:
                continue
            cats.update(counts)
            cat_mats.update(counts.keys())
            title = r.title or "Collection"
            fpath = paths.get(r.folder_id) if r.folder_id else None
            hay = " ".join(x for x in (title, fpath) if x).lower()
            if needle and needle not in hay:
                continue
            out.append(CatalogMaterial(
                id=r.id, kind="collection", title=title, folder_path=fpath, category_counts=counts,
                question_total=sum(counts.values()), jlpt_level=r.jlpt_level, source="document",
                file_type="collection", source_note=None, published_at=pub_at.get(r.id) or r.updated_at))
    out.sort(key=lambda x: x.title.lower())
    return LearningCatalog(level=level, levels=[CatalogLevel(level=lv, materials=a, questions=b)
                                                for lv, (a, b) in levels.items()],
                           categories={c: cats.get(c, 0) for c in CATEGORY_ORDER}, materials=out,
                           category_materials={c: cat_mats.get(c, 0) for c in CATEGORY_ORDER},
                           query=needle or None)


def _filter_key(body: CatalogSessionIn) -> str:
    key = f"N{body.level}:" + "+".join(body.categories)
    extra = []
    if body.material_ids:
        extra.append("m=" + ",".join(sorted(str(x) for x in body.material_ids)))
    if body.count:
        extra.append(f"n={body.count}")
    if body.include_unverified_keys:
        extra.append("ai=1")
    if body.difficulty:
        extra.append("d=" + "".join(str(d) for d in body.difficulty))
    if body.recommend:
        extra.append("rec=1")
    # Format lama (tanpa tambahan) dipertahankan supaya sesi yang sedang berjalan tetap bisa dilanjutkan
    return key + ("|" + ";".join(extra) if extra else "")


def _pool(db: Session, user: User, body: CatalogSessionIn):
    """Soal yang boleh masuk sesi: dari materi yang ditransfer + published pada level terpilih (opsional hanya
    materi yang dipilih), hanya kategori terpilih, aturan "layak dikerjakan" mesin Practice, lalu scope mode."""
    from datetime import UTC, datetime

    from app.services.practice_service import _gradable, _mode_scope
    mats = _transferred_materials(db)
    facts = lms._Facts(db, user, mats, include_unverified=body.include_unverified_keys) if mats else None
    folders = lms._folders(db, user, {m.owner_id for m in mats}) if mats else {}
    picked = set(body.material_ids)
    chosen = [m for m in mats if (o := lms._out(m, facts, folders)) is not None and o.jlpt_level == body.level
              and (not picked or m.id in picked)]
    colls = [r for r in qb.transferred_collections(db) if r.jlpt_level == body.level and (not picked or r.id in picked)]
    if not chosen and not colls:
        return None, []
    docs, media = [], []
    for m in chosen:
        (docs if m.document_id else media).append(m.document_id or m.media_asset_id)
    for la in db.scalars(select(LearningMaterialAsset).where(LearningMaterialAsset.material_id.in_([m.id for m in chosen]))):
        (docs if la.document_id else media).append(la.document_id or la.media_asset_id)
    src = []
    if colls:
        from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
        src.append(Question.id.in_(select(QBRQ.question_id).where(QBRQ.record_id.in_([r.id for r in colls]))))
    if docs:
        src.append(Question.source_document_id.in_(docs))
    if media:
        src.append(Question.audio_asset_id.in_(media))
    stmt = select(Question.id, Question.category).where(
        or_(*src), Question.category.in_(body.categories), _gradable(user, body.include_unverified_keys))
    if body.difficulty:
        stmt = stmt.where(Question.difficulty.in_(body.difficulty))
    stmt = _mode_scope(stmt, user, body.mode, datetime.now(UTC))
    return stmt, [*chosen, *colls]


def count_matching(db: Session, user: User, body: CatalogSessionIn) -> CatalogCountOut:
    stmt, chosen = _pool(db, user, body)
    if stmt is None:
        return CatalogCountOut(matching=0, materials=0)
    n = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    return CatalogCountOut(matching=n, materials=len(chosen))


def start_session(db: Session, user: User, body: CatalogSessionIn) -> CatalogSessionOut:
    """Start Learning dari Learning Center: sesi berisi soal dari materi yang ditransfer pada level terpilih, HANYA
    kategori yang dipilih, dengan mode Learning Setup (Study/Random/Review/Bookmarks) dan jumlah soal. Memakai
    mesin sesi Practice (ExamSession) yang sama. Sesi Study yang belum selesai dilanjutkan (resume)."""
    from app.services.practice_service import _recommend_order, _store
    key = _filter_key(body)
    resumable = body.mode == "learning"
    if resumable and not body.restart:
        cur = db.scalar(select(ExamSession).where(
            ExamSession.user_id == user.id, ExamSession.status == ExamStatus.IN_PROGRESS,
            ExamSession.config["learning_filter"]["key"].astext == key).order_by(ExamSession.started_at.desc()).limit(1))
        if cur is not None:
            return CatalogSessionOut(session_id=cur.id, resumed=True, total_questions=cur.total_questions)
    stmt, chosen = _pool(db, user, body)
    if stmt is None:
        raise HTTPException(422, detail={"code": "no_materials", "message": "No learning material for this level yet."})
    limit = min(body.count or MAX_SESSION_QUESTIONS, MAX_SESSION_QUESTIONS)
    if body.recommend:
        from datetime import UTC, datetime
        order = _recommend_order(db, user, datetime.now(UTC))
        ids = list(db.scalars(stmt.with_only_columns(Question.id).order_by(order).limit(limit)))
    elif body.mode == "random":
        ids = list(db.scalars(stmt.with_only_columns(Question.id).order_by(func.random()).limit(limit)))
    else:
        rows = db.execute(stmt.order_by(Question.source_document_id, Question.audio_start_ms.asc().nulls_last(),
                                        Question.source_page.asc().nulls_last(), Question.code)).all()
        seen: set[uuid.UUID] = set()
        ordered = []
        for cat in body.categories:  # urut per kategori pilihan, lalu urutan sumber
            for qid, c in rows:
                cv = c.value if hasattr(c, "value") else str(c)
                if cv == cat and qid not in seen:
                    seen.add(qid)
                    ordered.append(qid)
        ids = ordered[:limit]
    if not ids:
        msg = {"review": "No question needs review for this selection yet.",
               "bookmark": "No bookmarked question for this selection yet."}.get(
            body.mode, "No question is available for the selected categories.")
        raise HTTPException(422, detail={"code": "no_questions", "message": msg})
    if resumable and body.restart:
        for old in db.scalars(select(ExamSession).where(
                ExamSession.user_id == user.id, ExamSession.status == ExamStatus.IN_PROGRESS,
                ExamSession.config["learning_filter"]["key"].astext == key)):
            old.status = ExamStatus.ABANDONED
    mode = PracticeMode(body.mode)
    label = {"learning": "Learning Materials", "random": "Random", "review": "Review", "bookmark": "Bookmarks"}[body.mode]
    s = ExamSession(user_id=user.id, kind=ExamKind.PRACTICE, mode=mode, status=ExamStatus.IN_PROGRESS,
                    config={"title": f"{label} N{body.level}: " + ", ".join(body.categories),
                            "learning_filter": {"key": key, "level": body.level, "categories": body.categories,
                                                "material_ids": [str(m.id) for m in chosen] if body.material_ids else [],
                                                "mode": body.mode},
                            "filters": {"include_unverified_keys": body.include_unverified_keys,
                                        "categories": body.categories, "level": body.level,
                                        "difficulty": body.difficulty},
                            "recommend": body.recommend, "requested": body.count or len(ids)},
                    total_questions=len(ids))
    s = _store(db, user, s, ids)
    db.flush()
    return CatalogSessionOut(session_id=s.id, resumed=False, total_questions=len(ids))
