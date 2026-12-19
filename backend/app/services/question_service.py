"""Logika bank soal: CRUD, pencarian, filter, bookmark, catatan, tag, riwayat revisi.

Aturan kepemilikan:
- Soal sistem (owner_id NULL) bisa dibaca semua user, tapi tidak bisa diubah/dihapus. User bisa
  menduplikasinya menjadi miliknya sendiri.
- Soal milik user lain tidak pernah terlihat (404, bukan 403, agar keberadaannya tidak bocor).
"""
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import Select, and_, case, delete, exists, func, insert, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    Bookmark, Document, GrammarPattern, MediaAsset, MediaFolder, Question, QuestionExplanation, QuestionOption, QuestionRevision,
    ReadingPassage, StudyNote, Tag, User, UserAnswer, question_grammar, question_tags,
)
from app.models.enums import (
    AnswerOrigin, Category, ContentOrigin, ExplanationKind, MediaKind, SourceType, VerificationStatus,
)
from app.schemas.questions import (
    AttemptOut, FacetsOut, FolderBrief, GrammarBrief, MediaRef, NoteIn, NoteOut, QuestionDetail, QuestionHistory, QuestionIn,
    BankCategoryStat, BankFolderStat, BankSummaryOut, QuestionListItem, QuestionListOut, RevisionOut, Section,
    SortKey, SourceDocBrief, TagOut, VerificationIn,
)
from app.services import audit

# Bagian ujian JLPT. Moji-goi (文字・語彙) mencakup kanji dan kosakata sebagai satu bagian.
SECTION_CATEGORIES: dict[str, tuple[Category, ...]] = {
    "mojigoi": (Category.KANJI, Category.VOCABULARY),
    "bunpou": (Category.GRAMMAR,),
    "dokkai": (Category.READING,),
    "choukai": (Category.LISTENING,),
}
CATEGORY_SECTION = {c: sec for sec, cats in SECTION_CATEGORIES.items() for c in cats}

# Pengayaan teks sederhana yang bisa diisi langsung lewat form builder
TEXT_FIELDS = {
    "reading": ExplanationKind.FURIGANA,
    "translation_id": ExplanationKind.TRANSLATION_ID,
    "explanation": ExplanationKind.CORRECT_ANSWER,
}


def not_found() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, detail={"code": "not_found", "message": "Soal tidak ditemukan"})


def forbidden_system() -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, detail={
        "code": "read_only", "message": "Soal contoh sistem tidak bisa diubah. Duplikat dulu untuk menyuntingnya."})


def published_question_clause():
    """Soal dari sumber materi yang DITERBITKAN admin lewat Content Studio (dokumen/audio utama atau file paket).
    Hanya publish_status = published; draft, unpublished, dan archived tidak pernah terlihat user lain."""
    from app.models.learning_material import LearningMaterial as LM, LearningMaterialAsset as LMA
    pub = LM.publish_status == "published"
    docs = select(LM.document_id).where(pub, LM.document_id.is_not(None)).union_all(
        select(LMA.document_id).join(LM, LM.id == LMA.material_id).where(pub, LMA.document_id.is_not(None)))
    media = select(LM.media_asset_id).where(pub, LM.media_asset_id.is_not(None)).union_all(
        select(LMA.media_asset_id).join(LM, LM.id == LMA.material_id).where(pub, LMA.media_asset_id.is_not(None)))
    # Koleksi Question Bank (soal tanpa file) yang ditransfer ke Learning Material oleh admin
    from app.models.question_bank import QuestionBankRecord as QBR, QuestionBankRecordQuestion as QBRQ
    from app.models.question_bank import QuestionBankTransfer as QBT
    coll = (select(QBRQ.question_id).join(QBR, QBR.id == QBRQ.record_id)
            .join(QBT, (QBT.record_id == QBR.id) & (QBT.destination == "learning_material"))
            .where(QBR.kind == "collection", QBR.status == "saved", QBR.jlpt_level.is_not(None),
                   QBT.status.in_(("transferred", "outdated"))))
    return or_(Question.source_document_id.in_(docs), Question.audio_asset_id.in_(media), Question.id.in_(coll))


def visible_clause(user_id: uuid.UUID):
    """Soal sistem (owner NULL), milik user sendiri, atau berasal dari materi published. Mengubah soal tetap
    hanya untuk pemilik (get_owned), jadi materi published bersifat baca-saja bagi user lain."""
    return and_(Question.deleted_at.is_(None),
                or_(Question.owner_id.is_(None), Question.owner_id == user_id, published_question_clause()))


def _escape_like(s: str) -> str:
    return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# ---------------------------------------------------------------- baca

def get_visible(db: Session, user: User, qid: uuid.UUID) -> Question:
    q = db.scalar(select(Question).where(Question.id == qid, visible_clause(user.id))
                  .options(selectinload(Question.options), selectinload(Question.grammar_patterns)))
    if q is None:
        raise not_found()
    return q


def get_owned(db: Session, user: User, qid: uuid.UUID) -> Question:
    q = get_visible(db, user, qid)
    if q.owner_id != user.id:
        raise forbidden_system()
    return q


def _tags_for(db: Session, user: User, qids: list[uuid.UUID]) -> dict[uuid.UUID, list[str]]:
    if not qids:
        return {}
    rows = db.execute(
        select(question_tags.c.question_id, Tag.name).join(Tag, Tag.id == question_tags.c.tag_id)
        .where(question_tags.c.question_id.in_(qids), Tag.owner_id == user.id).order_by(Tag.name)
    ).all()
    out: dict[uuid.UUID, list[str]] = {}
    for qid, name in rows:
        out.setdefault(qid, []).append(name)
    return out


def _docs_for(db: Session, questions: list[Question]) -> dict[uuid.UUID, SourceDocBrief]:
    ids = {q.source_document_id for q in questions if q.source_document_id}
    if not ids:
        return {}
    return {d.id: SourceDocBrief(id=d.id, filename=d.original_filename)
            for d in db.scalars(select(Document).where(Document.id.in_(ids)))}


def _base_query(user: User) -> Select:
    return select(Question).where(visible_clause(user.id))


def list_questions(
    db: Session, user: User, *, q: str | None = None, category: Category | None = None,
    grammar_id: uuid.UUID | None = None, difficulty: list[int] | None = None,
    source_document_id: uuid.UUID | None = None, tag: str | None = None, bookmarked: bool = False,
    folder_id: uuid.UUID | None = None,
    verification: VerificationStatus | None = None, answer_origin: AnswerOrigin | None = None,
    ownership: str | None = None, unanswered: bool = False, sort: SortKey = "newest", page: int = 1,
    page_size: int = 20, section: Section | None = None, unfiled: bool = False,
    needs_classification: bool = False,
) -> QuestionListOut:
    stmt = _base_query(user)
    if q:
        pat = f"%{_escape_like(q.strip())}%"
        stmt = stmt.where(or_(
            Question.stem_ja.ilike(pat, escape="\\"),
            Question.code.ilike(pat, escape="\\"),
            Question.prompt_ja.ilike(pat, escape="\\"),
            Question.passage_ja.ilike(pat, escape="\\"),
            exists().where(ReadingPassage.id == Question.passage_id,
                           ReadingPassage.passage_text.ilike(pat, escape="\\")),
            Question.target_text.ilike(pat, escape="\\"),
            exists().where(QuestionOption.question_id == Question.id, QuestionOption.text_ja.ilike(pat, escape="\\")),
            exists().where(QuestionExplanation.question_id == Question.id,
                           QuestionExplanation.kind.in_([ExplanationKind.TRANSLATION_ID, ExplanationKind.FURIGANA]),
                           QuestionExplanation.content["text"].astext.ilike(pat, escape="\\")),
            exists().where(question_grammar.c.question_id == Question.id,
                           question_grammar.c.grammar_id == GrammarPattern.id,
                           or_(GrammarPattern.pattern.ilike(pat, escape="\\"),
                               GrammarPattern.reading.ilike(pat, escape="\\"))),
        ))
    if category:
        stmt = stmt.where(Question.category == category)
    if section:
        stmt = stmt.where(Question.category.in_(SECTION_CATEGORIES[section]), Question.needs_classification.is_(False))
    if needs_classification:
        stmt = stmt.where(Question.needs_classification.is_(True))
    if grammar_id:
        stmt = stmt.where(exists().where(question_grammar.c.question_id == Question.id,
                                         question_grammar.c.grammar_id == grammar_id))
    if difficulty:
        stmt = stmt.where(Question.difficulty.in_(difficulty))
    if source_document_id:
        stmt = stmt.where(Question.source_document_id == source_document_id)
    if folder_id:
        stmt = stmt.where(Question.folder_id == folder_id)
    elif unfiled:
        stmt = stmt.where(Question.folder_id.is_(None))
    if tag:
        stmt = stmt.where(exists().where(question_tags.c.question_id == Question.id, question_tags.c.tag_id == Tag.id,
                                         Tag.owner_id == user.id, func.lower(Tag.name) == tag.strip().lower()))
    if bookmarked:
        stmt = stmt.where(exists().where(Bookmark.question_id == Question.id, Bookmark.user_id == user.id))
    if verification:
        stmt = stmt.where(Question.verification_status == verification)
    if answer_origin:
        stmt = stmt.where(Question.answer_origin == answer_origin)
    if ownership == "own":
        stmt = stmt.where(Question.owner_id == user.id)
    elif ownership == "system":
        stmt = stmt.where(Question.owner_id.is_(None))

    stats = (select(UserAnswer.question_id.label("qid"), func.count().label("attempts"),
                    func.sum(case((UserAnswer.is_correct, 1), else_=0)).label("correct"))
             .where(UserAnswer.user_id == user.id).group_by(UserAnswer.question_id).subquery())
    if unanswered:
        stmt = stmt.where(~exists().where(UserAnswer.question_id == Question.id, UserAnswer.user_id == user.id))

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0

    stmt = stmt.outerjoin(stats, stats.c.qid == Question.id).add_columns(
        func.coalesce(stats.c.attempts, 0), func.coalesce(stats.c.correct, 0))
    order = {
        "newest": [Question.created_at.desc(), Question.code.desc()],
        "oldest": [Question.created_at.asc(), Question.code.asc()],
        "difficulty_asc": [Question.difficulty.asc(), Question.code.asc()],
        "difficulty_desc": [Question.difficulty.desc(), Question.code.asc()],
        "code": [Question.code.asc()],
        # Soal yang sudah dicoba dengan akurasi terendah lebih dulu, yang belum dicoba di akhir
        "weakest": [(func.coalesce(stats.c.correct, 0) * 1.0 / func.nullif(stats.c.attempts, 0)).asc().nulls_last(),
                    Question.code.asc()],
    }[sort]
    rows = db.execute(stmt.order_by(*order).offset((page - 1) * page_size).limit(page_size)
                      .options(selectinload(Question.grammar_patterns))).all()
    questions = [r[0] for r in rows]
    qids = [q.id for q in questions]
    tags = _tags_for(db, user, qids)
    docs = _docs_for(db, questions)
    bm = set(db.scalars(select(Bookmark.question_id).where(Bookmark.user_id == user.id, Bookmark.question_id.in_(qids)))) if qids else set()
    noted = set(db.scalars(select(StudyNote.question_id).where(StudyNote.user_id == user.id, StudyNote.question_id.in_(qids)))) if qids else set()
    fnames = _folder_names(db, user, questions)
    items = [
        QuestionListItem(
            id=q.id, code=q.code, category=q.category, question_type=q.question_type, stem_ja=q.stem_ja,
            target_text=q.target_text, difficulty=q.difficulty, answer_origin=q.answer_origin,
            verification_status=q.verification_status, source_type=q.source_type,
            source_document=docs.get(q.source_document_id) if q.source_document_id else None,
            is_own=q.owner_id == user.id, is_bookmarked=q.id in bm, has_note=q.id in noted,
            grammar=[GrammarBrief.model_validate(g) for g in q.grammar_patterns], tags=tags.get(q.id, []),
            attempts=int(attempts), correct=int(correct), created_at=q.created_at, has_audio=q.audio_asset_id is not None,
            folder=_folder_brief(q, fnames), needs_classification=q.needs_classification,
        )
        for q, attempts, correct in rows
    ]
    return QuestionListOut(items=items, total=total, page=page, page_size=page_size)


def _folder_names(db: Session, user: User, questions: list[Question]) -> dict[uuid.UUID, str]:
    ids = {q.folder_id for q in questions if q.folder_id and q.owner_id == user.id}
    if not ids:
        return {}
    return dict(db.execute(select(MediaFolder.id, MediaFolder.name).where(
        MediaFolder.id.in_(ids), MediaFolder.owner_id == user.id)).all())


def _folder_brief(q: Question, names: dict[uuid.UUID, str]) -> FolderBrief | None:
    if q.folder_id and q.folder_id in names:
        return FolderBrief(id=q.folder_id, name=names[q.folder_id])
    return None


def _text_explanations(expls: list[QuestionExplanation]) -> dict[str, str | None]:
    by_kind = {e.kind: e for e in expls if e.language == "id"}
    out: dict[str, str | None] = {}
    for field, kind in TEXT_FIELDS.items():
        e = by_kind.get(kind)
        out[field] = e.content.get("text") if e and isinstance(e.content, dict) else None
    return out


def question_detail(db: Session, user: User, q: Question) -> QuestionDetail:
    expls = list(db.scalars(select(QuestionExplanation).where(QuestionExplanation.question_id == q.id)
                            .order_by(QuestionExplanation.kind)))
    notes = list(db.scalars(select(StudyNote).where(StudyNote.question_id == q.id, StudyNote.user_id == user.id)
                            .order_by(StudyNote.created_at.desc())))
    attempts, correct = db.execute(
        select(func.count(), func.coalesce(func.sum(case((UserAnswer.is_correct, 1), else_=0)), 0))
        .where(UserAnswer.user_id == user.id, UserAnswer.question_id == q.id)).one()
    docs = _docs_for(db, [q])
    texts = _text_explanations(expls)
    return QuestionDetail(
        id=q.id, code=q.code, category=q.category, question_type=q.question_type, stem_ja=q.stem_ja,
        target_text=q.target_text, difficulty=q.difficulty, answer_origin=q.answer_origin,
        verification_status=q.verification_status, source_type=q.source_type,
        source_document=docs.get(q.source_document_id) if q.source_document_id else None,
        is_own=q.owner_id == user.id,
        is_bookmarked=db.get(Bookmark, (user.id, q.id)) is not None, has_note=bool(notes),
        grammar=[GrammarBrief.model_validate(g) for g in q.grammar_patterns],
        tags=_tags_for(db, user, [q.id]).get(q.id, []), attempts=int(attempts), correct=int(correct),
        created_at=q.created_at, updated_at=q.updated_at, prompt_ja=q.prompt_ja, passage_ja=q.effective_passage_ja,
        shared_passage=shared_passage_brief(db, q),
        source_page=q.source_page, options=q.options, explanations=expls,
        notes=[NoteOut.model_validate(n) for n in notes], has_audio=q.audio_asset_id is not None,
        audio_start_ms=q.audio_start_ms, audio_end_ms=q.audio_end_ms,
        audio=_media_ref(db, q.audio_asset_id), image=_media_ref(db, q.image_asset_id),
        folder=_folder_brief(q, _folder_names(db, user, [q])), **texts,
    )


def _media_ref(db: Session, asset_id: uuid.UUID | None) -> MediaRef | None:
    if asset_id is None:
        return None
    a = db.get(MediaAsset, asset_id)
    return MediaRef.model_validate(a) if a else None


# ---------------------------------------------------------------- tulis

def snapshot(db: Session, q: Question) -> dict:
    expls = db.scalars(select(QuestionExplanation).where(QuestionExplanation.question_id == q.id)).all()
    return {
        "category": q.category.value, "question_type": q.question_type, "prompt_ja": q.prompt_ja,
        "stem_ja": q.stem_ja, "target_text": q.target_text, "passage_ja": q.passage_ja,
        "passage_id": str(q.passage_id) if q.passage_id else None, "difficulty": q.difficulty,
        "answer_origin": q.answer_origin.value, "verification_status": q.verification_status.value,
        "options": [{"position": o.position, "text_ja": o.text_ja, "is_correct": o.is_correct} for o in q.options],
        "grammar": [g.pattern for g in q.grammar_patterns],
        "audio_asset_id": str(q.audio_asset_id) if q.audio_asset_id else None,
        "image_asset_id": str(q.image_asset_id) if q.image_asset_id else None,
        "folder_id": str(q.folder_id) if q.folder_id else None,
        **_text_explanations(list(expls)),
    }


def add_revision(db: Session, user: User, q: Question, note: str | None) -> None:
    db.flush()
    db.refresh(q, ["options", "grammar_patterns"])
    last = db.scalar(select(func.max(QuestionRevision.revision_no)).where(QuestionRevision.question_id == q.id)) or 0
    db.add(QuestionRevision(question_id=q.id, revision_no=last + 1, snapshot=snapshot(db, q), changed_by=user.id,
                            change_note=note))


def _grammar(db: Session, ids: list[uuid.UUID], user: User | None = None) -> list[GrammarPattern]:
    if not ids:
        return []
    stmt = select(GrammarPattern).where(GrammarPattern.id.in_(ids))
    if user is not None:  # hanya pola sistem atau milik user sendiri
        stmt = stmt.where(or_(GrammarPattern.owner_id.is_(None), GrammarPattern.owner_id == user.id))
    found = list(db.scalars(stmt))
    if len(found) != len(set(ids)):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail={
            "code": "unknown_grammar", "message": "Pola grammar tidak ditemukan"})
    return found


def set_tags(db: Session, user: User, q: Question, names: list[str]) -> None:
    db.execute(delete(question_tags).where(
        question_tags.c.question_id == q.id,
        question_tags.c.tag_id.in_(select(Tag.id).where(Tag.owner_id == user.id))))
    if not names:
        return
    existing = {t.name.lower(): t for t in db.scalars(select(Tag).where(Tag.owner_id == user.id))}
    tag_ids = []
    for n in names:
        t = existing.get(n.lower())
        if t is None:
            t = Tag(owner_id=user.id, name=n)
            db.add(t)
            db.flush()
            existing[n.lower()] = t
        tag_ids.append(t.id)
    db.execute(insert(question_tags), [{"question_id": q.id, "tag_id": tid} for tid in tag_ids])


def set_text_explanation(db: Session, user: User, q: Question, kind: ExplanationKind, text: str | None,
                         origin: ContentOrigin = ContentOrigin.USER) -> None:
    current = db.scalar(select(QuestionExplanation).where(
        QuestionExplanation.question_id == q.id, QuestionExplanation.kind == kind, QuestionExplanation.language == "id"))
    if text is None:
        if current is not None and current.origin == ContentOrigin.USER:
            db.delete(current)
        return
    if current is not None:
        if current.content.get("text") == text:
            return
        # Penyuntingan user atas konten AI mengubah asalnya menjadi user (sudah ditinjau manusia)
        current.content = {**current.content, "text": text}
        current.origin = origin
        current.verification_status = _text_status(origin)
        current.created_by = user.id
    else:
        db.add(QuestionExplanation(question_id=q.id, kind=kind, language="id", content={"text": text}, origin=origin,
                                   verification_status=_text_status(origin), created_by=user.id))


def _text_status(origin: ContentOrigin) -> VerificationStatus:
    if origin == ContentOrigin.USER:
        return VerificationStatus.VERIFIED
    return VerificationStatus.NEEDS_REVIEW if origin == ContentOrigin.AI_GENERATED else VerificationStatus.UNVERIFIED


def _apply(db: Session, user: User, q: Question, data: QuestionIn, *, answer_origin_if_set: AnswerOrigin) -> None:
    q.category = data.category
    q.question_type = data.question_type
    q.prompt_ja = data.prompt_ja
    q.stem_ja = data.stem_ja
    q.target_text = data.target_text
    if q.passage_id is None:
        q.passage_ja = data.passage_ja
    # Soal yang tertaut bacaan bersama: bacaan diedit sekali dari kartu bacaan (berlaku ke semua soalnya), bukan
    # disalin ke soal ini. passage_ja lama dibiarkan sebagai snapshot.
    q.difficulty = data.difficulty

    old = [(o.text_ja, o.is_correct) for o in q.options]
    new = [(o.text_ja, data.correct_position == i + 1) for i, o in enumerate(data.options)]
    if old != new:
        # Hapus dulu agar unique (question_id, position) dan satu-jawaban-benar tidak bentrok saat flush
        q.options.clear()
        db.flush()
        q.options.extend(QuestionOption(position=i + 1, text_ja=t, is_correct=c) for i, (t, c) in enumerate(new))
        answer_changed = [c for _, c in old] != [c for _, c in new]
        if answer_changed:
            q.answer_origin = answer_origin_if_set if data.correct_position else AnswerOrigin.UNKNOWN
    if data.correct_position is None:
        q.answer_origin = AnswerOrigin.UNKNOWN
    q.grammar_patterns = _grammar(db, data.grammar_ids, user)
    _set_media(db, user, q, data)
    if data.verification_status is not None:
        q.verification_status = data.verification_status
    elif data.correct_position is None:
        q.verification_status = VerificationStatus.NEEDS_REVIEW


def _set_media(db: Session, user: User, q: Question, data: QuestionIn) -> None:
    from app.services.media_service import readable_asset
    # Media harus milik user, atau sudah dipakai soal lain yang boleh dilihat user (mis. duplikat soal contoh)
    for asset_id, kind, label in ((data.audio_asset_id, MediaKind.AUDIO, "audio"), (data.image_asset_id, MediaKind.IMAGE, "gambar")):
        if asset_id is not None and readable_asset(db, user, asset_id).kind != kind:
            raise HTTPException(422, detail={"code": "media_wrong_kind", "message": f"File yang dipilih bukan {label}"})
    q.audio_asset_id = data.audio_asset_id
    q.image_asset_id = data.image_asset_id
    if "folder_id" in data.model_fields_set:
        if data.folder_id is not None:
            from app.services.media_service import own_folder
            own_folder(db, user, data.folder_id)
        q.folder_id = data.folder_id


def create_question(db: Session, user: User, data: QuestionIn, *, source_type: SourceType = SourceType.MANUAL,
                    source_document_id: uuid.UUID | None = None, source_page: int | None = None,
                    answer_origin: AnswerOrigin = AnswerOrigin.USER_VERIFIED,
                    text_origin: ContentOrigin = ContentOrigin.USER) -> Question:
    q = Question(owner_id=user.id, created_by=user.id, source_type=source_type, category=data.category,
                 stem_ja=data.stem_ja, source_document_id=source_document_id, source_page=source_page,
                 verification_status=data.verification_status or VerificationStatus.UNVERIFIED,
                 answer_origin=answer_origin if data.correct_position else AnswerOrigin.UNKNOWN)
    q.options = []
    db.add(q)
    db.flush()
    _apply(db, user, q, data, answer_origin_if_set=answer_origin)
    db.flush()
    for field, kind in TEXT_FIELDS.items():
        origin = ContentOrigin(data.generated_fields[field]) if field in data.generated_fields else text_origin
        set_text_explanation(db, user, q, kind, getattr(data, field), origin=origin)
    set_tags(db, user, q, data.tags)
    add_revision(db, user, q, data.change_note or "Dibuat")
    audit.record(db, "question.created", user.id, "question", str(q.id), meta={"source": source_type.value})
    return q


def update_question(db: Session, user: User, qid: uuid.UUID, data: QuestionIn) -> Question:
    q = get_owned(db, user, qid)
    before = (q.prompt_ja, q.stem_ja, q.effective_passage_ja if q.passage_id else q.passage_ja, q.target_text, [o.text_ja for o in sorted(q.options, key=lambda o: o.position)])
    after = (data.prompt_ja, data.stem_ja, q.effective_passage_ja if q.passage_id else data.passage_ja, data.target_text, [o.text_ja for o in data.options])
    if before != after:
        from app.services.ai_service import invalidate_generated
        invalidate_generated(db, q)
    _apply(db, user, q, data, answer_origin_if_set=AnswerOrigin.USER_VERIFIED)
    for field, kind in TEXT_FIELDS.items():
        origin = ContentOrigin(data.generated_fields[field]) if field in data.generated_fields else ContentOrigin.USER
        set_text_explanation(db, user, q, kind, getattr(data, field), origin=origin)
    set_tags(db, user, q, data.tags)
    q.needs_classification = False  # user sudah menyimpan kategori secara sadar
    q.updated_at = datetime.now(UTC)
    add_revision(db, user, q, data.change_note or "Diubah")
    audit.record(db, "question.updated", user.id, "question", str(q.id))
    return q


def delete_question(db: Session, user: User, qid: uuid.UUID) -> None:
    q = get_owned(db, user, qid)
    q.deleted_at = datetime.now(UTC)
    audit.record(db, "question.deleted", user.id, "question", str(q.id))


def duplicate_question(db: Session, user: User, qid: uuid.UUID) -> Question:
    src = get_visible(db, user, qid)
    texts = _text_explanations(list(db.scalars(select(QuestionExplanation).where(QuestionExplanation.question_id == src.id))))
    correct = next((o.position for o in src.options if o.is_correct), None)
    data = QuestionIn(
        category=src.category, question_type=src.question_type, prompt_ja=src.prompt_ja, stem_ja=src.stem_ja,
        target_text=src.target_text, passage_ja=src.effective_passage_ja if src.owner_id != user.id else src.passage_ja,
        options=[{"text_ja": o.text_ja} for o in src.options], correct_position=correct,
        difficulty=src.difficulty, grammar_ids=[g.id for g in src.grammar_patterns],
        tags=_tags_for(db, user, [src.id]).get(src.id, []), change_note=f"Duplikat dari {src.code}",
        audio_asset_id=src.audio_asset_id, image_asset_id=src.image_asset_id,
        **({"folder_id": src.folder_id} if src.owner_id == user.id and src.folder_id else {}), **texts,
    )
    q = create_question(db, user, data, source_type=src.source_type if src.source_type != SourceType.SEED else SourceType.MANUAL,
                        source_document_id=src.source_document_id, source_page=src.source_page,
                        answer_origin=src.answer_origin)
    if src.owner_id == user.id and src.passage_id:
        q.passage_id = src.passage_id   # duplikat milik sendiri tetap memakai bacaan bersama yang sama
    q.verification_status = src.verification_status
    # Salin pengayaan lain (mis. hasil AI) apa adanya, termasuk asal dan status verifikasinya
    for e in db.scalars(select(QuestionExplanation).where(QuestionExplanation.question_id == src.id,
                                                          QuestionExplanation.kind.not_in(list(TEXT_FIELDS.values())))):
        db.add(QuestionExplanation(question_id=q.id, kind=e.kind, language=e.language, content=e.content, origin=e.origin,
                                   verification_status=e.verification_status, llm_model=e.llm_model,
                                   prompt_version=e.prompt_version, created_by=e.created_by))
    return q


def set_verification(db: Session, user: User, qid: uuid.UUID, body: VerificationIn) -> Question:
    q = get_owned(db, user, qid)
    if body.correct_position is not None:
        if not 1 <= body.correct_position <= len(q.options):
            raise HTTPException(422, detail={"code": "bad_position", "message": "Posisi jawaban tidak valid"})
        for o in q.options:
            o.is_correct = False
        db.flush()
        for o in q.options:
            o.is_correct = o.position == body.correct_position
        q.answer_origin = AnswerOrigin.USER_VERIFIED
    if body.verification_status == VerificationStatus.VERIFIED and not any(o.is_correct for o in q.options):
        raise HTTPException(422, detail={"code": "no_answer", "message": "Tentukan kunci jawaban sebelum verifikasi"})
    if body.verification_status == VerificationStatus.VERIFIED and q.answer_origin == AnswerOrigin.AI_SUGGESTED:
        # User menyetujui jawaban saran AI secara eksplisit
        q.answer_origin = AnswerOrigin.USER_VERIFIED
    q.verification_status = body.verification_status
    add_revision(db, user, q, f"Status verifikasi: {body.verification_status.value}")
    return q


# ---------------------------------------------------------------- bookmark, catatan, riwayat

def set_bookmark(db: Session, user: User, qid: uuid.UUID, on: bool) -> None:
    get_visible(db, user, qid)
    current = db.get(Bookmark, (user.id, qid))
    if on and current is None:
        db.add(Bookmark(user_id=user.id, question_id=qid))
    elif not on and current is not None:
        db.delete(current)


def add_note(db: Session, user: User, qid: uuid.UUID, body: NoteIn) -> StudyNote:
    get_visible(db, user, qid)
    n = StudyNote(user_id=user.id, question_id=qid, body=body.body)
    db.add(n)
    db.flush()
    return n


def _own_note(db: Session, user: User, note_id: uuid.UUID) -> StudyNote:
    n = db.get(StudyNote, note_id)
    if n is None or n.user_id != user.id:
        raise HTTPException(404, detail={"code": "not_found", "message": "Catatan tidak ditemukan"})
    return n


def update_note(db: Session, user: User, note_id: uuid.UUID, body: NoteIn) -> StudyNote:
    n = _own_note(db, user, note_id)
    n.body = body.body
    return n


def delete_note(db: Session, user: User, note_id: uuid.UUID) -> None:
    db.delete(_own_note(db, user, note_id))


def history(db: Session, user: User, qid: uuid.UUID) -> QuestionHistory:
    q = get_visible(db, user, qid)
    revs = db.scalars(select(QuestionRevision).where(QuestionRevision.question_id == q.id)
                      .order_by(QuestionRevision.revision_no.desc())).all()
    pos = {o.id: o.position for o in q.options}
    answers = db.scalars(select(UserAnswer).where(UserAnswer.question_id == q.id, UserAnswer.user_id == user.id)
                         .order_by(UserAnswer.answered_at.desc()).limit(100)).all()
    return QuestionHistory(
        revisions=[RevisionOut(revision_no=r.revision_no, change_note=r.change_note, created_at=r.created_at,
                               snapshot=r.snapshot) for r in revs],
        attempts=[AttemptOut(answered_at=a.answered_at, is_correct=a.is_correct,
                             selected_position=pos.get(a.selected_option_id) if a.selected_option_id else None,
                             time_spent_ms=a.time_spent_ms, mode=a.mode.value) for a in answers],
    )


def facets(db: Session, user: User) -> FacetsOut:
    vis = visible_clause(user.id)
    docs = db.execute(
        select(Document.id, Document.original_filename).where(
            Document.owner_id == user.id, Document.deleted_at.is_(None),
            exists().where(Question.source_document_id == Document.id, vis))
        .order_by(Document.created_at.desc())).all()
    tag_rows = db.execute(
        select(Tag.id, Tag.name, func.count(Question.id))
        .select_from(Tag).outerjoin(question_tags, question_tags.c.tag_id == Tag.id)
        .outerjoin(Question, and_(Question.id == question_tags.c.question_id, vis))
        .where(Tag.owner_id == user.id).group_by(Tag.id, Tag.name).order_by(Tag.name)).all()
    grammar = db.scalars(select(GrammarPattern).where(or_(GrammarPattern.owner_id.is_(None), GrammarPattern.owner_id == user.id))
                         .order_by(GrammarPattern.jlpt_level, GrammarPattern.pattern)).all()
    folder_rows = db.execute(
        select(MediaFolder.id, MediaFolder.name, func.count(Question.id))
        .select_from(MediaFolder).outerjoin(Question, and_(Question.folder_id == MediaFolder.id,
                                                          Question.deleted_at.is_(None)))
        .where(MediaFolder.owner_id == user.id).group_by(MediaFolder.id, MediaFolder.name)
        .order_by(MediaFolder.name)).all()
    return FacetsOut(
        folders=[FolderBrief(id=i, name=n, question_count=c) for i, n, c in folder_rows],
        documents=[SourceDocBrief(id=i, filename=f) for i, f in docs],
        tags=[TagOut(id=i, name=n, question_count=c) for i, n, c in tag_rows],
        grammar=[GrammarBrief.model_validate(g) for g in grammar],
    )


def bank_summary(db: Session, user: User) -> BankSummaryOut:
    """Ringkasan Question Bank per folder (media_folders) dan per bagian ujian, dari data asli.

    Progres = soal yang pernah dijawab user minimal sekali. Soal tanpa folder (termasuk soal
    contoh sistem) dikumpulkan sebagai "Belum dikelompokkan" (folder_id None).
    """
    vis = visible_clause(user.id)
    answered = exists().where(UserAnswer.question_id == Question.id, UserAnswer.user_id == user.id)
    marked = exists().where(Bookmark.question_id == Question.id, Bookmark.user_id == user.id)
    rows = db.execute(
        select(Question.folder_id, Question.category, Question.needs_classification.label("nc"),
               func.count().label("total"),
               func.sum(case((answered, 1), else_=0)).label("answered"),
               func.sum(case((marked, 1), else_=0)).label("bookmarked"),
               func.max(Question.updated_at).label("updated"))
        .where(vis).group_by(Question.folder_id, Question.category, Question.needs_classification)).all()

    def empty() -> dict:
        return {"total": 0, "answered": 0, "bookmarked": 0, "updated": None, "unclassified": 0,
                "sections": {k: [0, 0] for k in SECTION_CATEGORIES}, "by_cat": {}}

    agg: dict[uuid.UUID | None, dict] = {}
    for r in rows:
        a = agg.setdefault(r.folder_id, empty())
        total, ans, bm = int(r.total), int(r.answered or 0), int(r.bookmarked or 0)
        a["total"] += total
        a["answered"] += ans
        a["bookmarked"] += bm
        if r.updated and (a["updated"] is None or r.updated > a["updated"]):
            a["updated"] = r.updated
        sec = CATEGORY_SECTION.get(Category(r.category))
        if r.nc:
            a["unclassified"] += total
        elif sec:
            a["sections"][sec][0] += total
            a["sections"][sec][1] += ans
        a["by_cat"][str(Category(r.category).value)] = total

    def stat(a: dict) -> dict:
        return {
            "question_count": a["total"], "answered_count": a["answered"], "bookmarked_count": a["bookmarked"],
            "sections": [BankCategoryStat(key=k, total=v[0], answered=v[1]) for k, v in a["sections"].items()],
            "category_counts": a["by_cat"], "unclassified_count": a["unclassified"],
        }

    folders = list(db.scalars(select(MediaFolder).where(MediaFolder.owner_id == user.id)))
    by_id = {f.id: f for f in folders}

    def path(f: MediaFolder) -> str:
        names, cur, n = [], f, 0
        while cur is not None and n <= 8:
            names.insert(0, cur.name)
            cur, n = by_id.get(cur.parent_id) if cur.parent_id else None, n + 1
        return " / ".join(names)

    out = []
    for f in folders:
        a = agg.get(f.id, empty())
        upd = max([d for d in (f.updated_at, a["updated"]) if d is not None], default=f.created_at)
        out.append(BankFolderStat(id=f.id, name=f.name, path=path(f), parent_id=f.parent_id,
                                  jlpt_level=f.jlpt_level, created_at=f.created_at,
                                  updated_at=upd, **stat(a)))
    out.sort(key=lambda o: o.updated_at, reverse=True)
    u = agg.get(None, empty())
    unfiled = BankFolderStat(id=None, name="Belum dikelompokkan", path="Belum dikelompokkan", parent_id=None,
                             jlpt_level=None, created_at=None, updated_at=u["updated"], **stat(u))
    totals = [a for a in agg.values()]
    return BankSummaryOut(
        folders=out, unfiled=unfiled,
        total_folders=len(folders),
        total_questions=sum(a["total"] for a in totals),
        answered_questions=sum(a["answered"] for a in totals),
        bookmarked_questions=sum(a["bookmarked"] for a in totals),
        needs_classification=sum(a["unclassified"] for a in totals),
    )


def shared_passage_brief(db: Session, q: Question) -> dict | None:
    """Ringkasan bacaan bersama untuk detail soal: jumlah soal tertaut + urutan soal ini."""
    p = q.passage
    if p is None or p.deleted_at is not None:
        return None
    n = db.scalar(select(func.count()).select_from(Question).where(Question.passage_id == p.id,
                                                                    Question.deleted_at.is_(None))) or 0
    return {"id": str(p.id), "key": p.passage_key, "page_start": p.page_start, "page_end": p.page_end,
            "review_status": p.review_status, "question_count": int(n), "question_order": q.question_order,
            "source_question_number": q.source_question_number, "job_id": str(p.job_id) if p.job_id else None}
