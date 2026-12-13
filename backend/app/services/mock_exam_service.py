"""Mock Examination v2: level N1-N5, sumber soal, timer per bagian yang tersimpan di database, estimasi skor.

Timer: setiap bagian punya jatah detik. Klien mengirim tick berkala. Server menambah waktu terpakai sebesar
selisih sejak tick terakhir, dibatasi TICK_CAP detik. Jadi bila pengguna keluar (tab ditutup, jaringan putus),
waktu berhenti berjalan paling lama TICK_CAP detik setelah tick terakhir, dan ujian bisa dilanjutkan dengan
sisa waktu yang tersimpan. Semua state ada di exam_sessions.config (JSONB), jawaban di user_answers.
"""
import uuid
from datetime import UTC, datetime

from sqlalchemy import and_, case, exists, func, or_, select
from sqlalchemy.orm import Session

from app.ai.mock_analysis import MOCK_ANALYSIS_VERSION, SYSTEM as ANALYSIS_SYSTEM, MockAnalysis, prompt as analysis_prompt
from app.models import (
    Document, ExamSession, ExamSessionQuestion, MediaAsset, MediaFolder, Question, QuestionOption, User, UserAnswer,
)
from app.models.enums import AnswerOrigin, Category, ExamKind, ExamStatus, MediaKind, PracticeMode, VerificationStatus
from app.schemas.practice import (
    MockAvailabilityOut, MockCreate, MockDocumentOut, MockFolderOut, MockScope, TimerOut, TimerSectionOut,
)
from app.services import audit
from app.services import mock_blueprint as bp
from app.services.question_service import visible_clause
from app.services.practice_service import (
    MIN_MOCK, _answers, _breakdown, _due, _err, _gradable, _last_wrong, submit,
)

TICK_CAP = 30
VERSION = 2

REC = {
    "kanji": ("Perkuat bacaan kanji", "Ulangi kanji dari soal yang salah di Kanji Library dan latih bacaan on/kun.",
              "/library/kanji"),
    "vocabulary": ("Tambah kosakata level ini", "Belajar satu set kosakata per hari di Master Kotoba lalu ulangi lewat flashcard.",
                   "/library/vocabulary"),
    "grammar": ("Ulangi pola grammar", "Buka Grammar Library untuk pola yang keliru dan kerjakan latihan kategori 文法.",
                "/grammar"),
    "reading": ("Latihan membaca berwaktu", "Kerjakan latihan 読解 mode ujian dengan timer untuk melatih kecepatan baca.",
                "/practice"),
    "listening": ("Latihan 聴解 dengan transkrip", "Dengarkan ulang audio di Media Library, lalu cocokkan dengan transkrip.",
                  "/media/chokai"),
}


# ------------------------------------------------------------------ cakupan soal

def _folder_tree(db: Session, user: User, roots: list[uuid.UUID]) -> list[uuid.UUID]:
    rows = db.execute(select(MediaFolder.id, MediaFolder.parent_id).where(MediaFolder.owner_id == user.id)).all()
    children: dict[uuid.UUID, list[uuid.UUID]] = {}
    for fid, pid in rows:
        children.setdefault(pid, []).append(fid)
    owned = {fid for fid, _ in rows}
    out, stack = [], [r for r in roots if r in owned]
    while stack:
        f = stack.pop()
        if f in out:
            continue
        out.append(f)
        stack += children.get(f, [])
    return out


def _level_clause(level: int, include_unleveled: bool):
    leveled = exists().where(MediaFolder.id == Question.folder_id, MediaFolder.jlpt_level == level)
    if not include_unleveled:
        return leveled
    unleveled = or_(Question.folder_id.is_(None),
                    exists().where(MediaFolder.id == Question.folder_id, MediaFolder.jlpt_level.is_(None)))
    return or_(leveled, unleveled)


def _unleveled_clause():
    return or_(Question.folder_id.is_(None),
               exists().where(MediaFolder.id == Question.folder_id, MediaFolder.jlpt_level.is_(None)))


def _scope(db: Session, user: User, sc: MockScope, *, with_source: bool = True) -> list:
    conds = [_gradable(user, sc.include_unverified_keys), _level_clause(sc.level, sc.include_unleveled)]
    if with_source:
        if sc.source == "bank" and sc.folder_ids:
            conds.append(Question.folder_id.in_(_folder_tree(db, user, sc.folder_ids) or [uuid.uuid4()]))
        if sc.source == "document":
            if not sc.source_document_id:
                raise _err(422, "document_required", "Pilih dokumen import sebagai sumber soal.")
            conds.append(Question.source_document_id == sc.source_document_id)
    if sc.audio_folder_id:
        conds.append(or_(Question.category != Category.LISTENING,
                         exists().where(MediaAsset.id == Question.audio_asset_id,
                                        MediaAsset.folder_id == sc.audio_folder_id)))
    return conds


def availability(db: Session, user: User, sc: MockScope) -> MockAvailabilityOut:
    conds = _scope(db, user, sc)
    by_cat = dict(db.execute(select(Question.category, func.count()).where(*conds).group_by(Question.category)).all())
    # Soal 聴解 yang berkunci tapi belum punya audio: tidak bisa dipakai, ditampilkan agar user tahu
    nc = _scope(db, user, MockScope(**{**sc.model_dump(), "audio_folder_id": None}))
    nc[0] = _gradable_no_audio(user, sc.include_unverified_keys)  # elemen pertama _scope adalah _gradable
    no_audio = db.scalar(select(func.count()).select_from(Question).where(
        *nc, Question.category == Category.LISTENING, Question.audio_asset_id.is_(None))) or 0
    unleveled = db.scalar(select(func.count()).select_from(Question).where(
        _gradable(user, sc.include_unverified_keys), _unleveled_clause())) or 0

    level_ok = [_gradable(user, sc.include_unverified_keys), _level_clause(sc.level, sc.include_unleveled)]
    fq = dict(db.execute(select(Question.folder_id, func.count()).where(*level_ok, Question.folder_id.is_not(None))
                         .group_by(Question.folder_id)).all())
    folder_rows = db.scalars(select(MediaFolder).where(MediaFolder.owner_id == user.id).order_by(MediaFolder.name))
    folders = [MockFolderOut(id=f.id, name=f.name, jlpt_level=f.jlpt_level, questions=fq.get(f.id, 0))
               for f in folder_rows
               if f.jlpt_level == sc.level or (sc.include_unleveled and f.jlpt_level is None and fq.get(f.id))]

    dq = db.execute(select(Question.source_document_id, func.count()).where(*level_ok, Question.source_document_id.is_not(None))
                    .group_by(Question.source_document_id)).all()
    documents = []
    if dq:
        counts = dict(dq)
        docs = db.execute(select(Document.id, Document.original_filename, MediaFolder.name)
                          .outerjoin(MediaFolder, MediaFolder.id == Document.folder_id)
                          .where(Document.id.in_(counts), Document.owner_id == user.id, Document.deleted_at.is_(None))
                          .order_by(Document.original_filename)).all()
        documents = [MockDocumentOut(id=i, filename=n, folder_name=fn, questions=counts[i]) for i, n, fn in docs]

    ac = db.execute(select(MediaFolder.id, MediaFolder.name, MediaFolder.jlpt_level, func.count(MediaAsset.id))
                    .join(MediaAsset, MediaAsset.folder_id == MediaFolder.id)
                    .where(MediaFolder.owner_id == user.id, MediaAsset.kind == MediaKind.AUDIO)
                    .group_by(MediaFolder.id, MediaFolder.name, MediaFolder.jlpt_level).order_by(MediaFolder.name)).all()
    audio_folders = [MockFolderOut(id=i, name=n, jlpt_level=lv, questions=c) for i, n, lv, c in ac]
    return MockAvailabilityOut(level=sc.level, blueprint=bp.blueprint(sc.level),
                               by_category={str(k): v for k, v in by_cat.items()}, total=sum(by_cat.values()),
                               listening_without_audio=no_audio, unleveled=unleveled, folders=folders,
                               documents=documents, audio_folders=audio_folders)


def _gradable_no_audio(user: User, include_unverified: bool):
    """Sama dengan _gradable tetapi tanpa syarat audio, untuk menghitung soal 聴解 yang belum ditautkan audio."""
    origins = [AnswerOrigin.SOURCE_DOCUMENT, AnswerOrigin.USER_VERIFIED]
    if include_unverified:
        origins.append(AnswerOrigin.AI_SUGGESTED)
    return and_(visible_clause(user.id), Question.verification_status != VerificationStatus.REJECTED,
                Question.answer_origin.in_(origins),
                exists().where(QuestionOption.question_id == Question.id, QuestionOption.is_correct.is_(True)))


# ------------------------------------------------------------------ membuat ujian

def create(db: Session, user: User, data: MockCreate) -> ExamSession:
    level, scale = data.level, bp.SCALES[data.scale]
    if data.time_mode == "custom" and not data.custom_minutes:
        raise _err(422, "custom_minutes_required", "Isi waktu kustom dalam menit.")
    conds = _scope(db, user, MockScope(**data.model_dump(include=set(MockScope.model_fields))))
    order = func.random()
    if data.source == "auto":
        # Pemilihan adaptif dari soal berkunci yang sudah ada: salah terakhir, jatuh tempo SRS, belum pernah dijawab
        answered = exists().where(UserAnswer.user_id == user.id, UserAnswer.question_id == Question.id)
        now = datetime.now(UTC)
        prio = case((_last_wrong(user), 0), (_due(user, now), 1), (~answered, 2), else_=3)
        order = (prio, func.random())
    selected = set(data.categories)
    picked: list[tuple[uuid.UUID, str]] = []
    shortage: dict[str, dict] = {}
    sections = []
    for key, title, cats, _minutes in bp.TIMED[level]:
        got_sec = 0
        for c in [c for c in cats if c in selected]:
            want = bp.target_count(level, c, scale)
            stmt = select(Question.id).where(*conds, Question.category == c)
            stmt = stmt.order_by(*order) if isinstance(order, tuple) else stmt.order_by(order)
            got = list(db.scalars(stmt.limit(want)))
            picked += [(q, key) for q in got]
            got_sec += len(got)
            if len(got) < want:
                shortage[c.value] = {"wanted": want, "got": len(got)}
        if got_sec:
            sections.append({"key": key, "title": title, "categories": [c.value for c in cats if c in selected],
                             "got": got_sec})
    if len(picked) < MIN_MOCK:
        raise _err(422, "not_enough_questions",
                   f"Mock N{level} butuh minimal {MIN_MOCK} soal berkunci di level ini. Saat ini tersedia {len(picked)}. "
                   "Pastikan folder Question Bank sudah diberi level, atau import soal dulu.")

    if data.time_mode == "official":
        for sec in sections:
            sec["limit_s"] = bp.section_minutes(level, sec["key"], sec["got"]) * 60
    else:
        official = {k: m for k, _, _, m in bp.TIMED[level]}
        weight = sum(official[s["key"]] for s in sections)
        for sec in sections:
            sec["limit_s"] = max(60, round(data.custom_minutes * 60 * official[sec["key"]] / weight))
    timer = {"sections": [{"key": s["key"], "title": s["title"], "categories": s["categories"], "limit_s": s["limit_s"],
                           "used_s": 0.0, "status": "active" if i == 0 else "pending"} for i, s in enumerate(sections)],
             "current": 0, "last_tick": None}
    tested = {c for s in sections for c in s["categories"]}
    full = all(any(c.value in tested for c in cats) for _, _, cats, _, _ in bp.SCORING[level])
    s = ExamSession(
        user_id=user.id, kind=ExamKind.MOCK_FULL if full else ExamKind.MOCK_LANGUAGE, mode=PracticeMode.MOCK,
        status=ExamStatus.IN_PROGRESS, total_questions=len(picked),
        time_limit_seconds=sum(x["limit_s"] for x in sections),
        config={"version": VERSION, "level": level, "title": f"Mock N{level}", "source": data.source,
                "categories": [c.value for c in data.categories], "folder_ids": [str(f) for f in data.folder_ids],
                "source_document_id": str(data.source_document_id) if data.source_document_id else None,
                "audio_folder_id": str(data.audio_folder_id) if data.audio_folder_id else None,
                "scale": data.scale, "time_mode": data.time_mode, "custom_minutes": data.custom_minutes,
                "include_unverified_keys": data.include_unverified_keys, "include_unleveled": data.include_unleveled,
                "ai_analysis": data.ai_analysis, "shortage": shortage, "timer": timer},
    )
    db.add(s)
    db.flush()
    for pos, (qid, key) in enumerate(picked, 1):
        db.add(ExamSessionQuestion(session_id=s.id, question_id=qid, position=pos, section=key))
    db.flush()
    audit.record(db, "practice.started", user.id, "exam_session", str(s.id),
                 meta={"mode": "mock", "n": len(picked), "level": level, "source": data.source})
    return s


# ------------------------------------------------------------------ timer

def is_v2(s: ExamSession) -> bool:
    return (s.config or {}).get("version") == VERSION and "timer" in (s.config or {})


def _save(s: ExamSession, timer: dict) -> None:
    s.config = {**s.config, "timer": timer}  # objek baru agar perubahan JSONB terdeteksi


def _live_used(timer: dict, sec: dict, now: datetime) -> float:
    used = sec["used_s"]
    if sec["status"] == "active" and timer.get("last_tick"):
        used += min(max(0.0, (now - datetime.fromisoformat(timer["last_tick"])).total_seconds()), TICK_CAP)
    return used


def tick(db: Session, user: User, s: ExamSession, *, resume: bool = False) -> None:
    if not is_v2(s) or s.status != ExamStatus.IN_PROGRESS:
        return
    now = datetime.now(UTC)
    t = {**s.config["timer"], "sections": [dict(x) for x in s.config["timer"]["sections"]]}
    cur = t["sections"][t["current"]]
    if not resume:
        cur["used_s"] = round(_live_used(t, cur, now), 2)
    t["last_tick"] = now.isoformat()
    _save(s, t)
    if cur["used_s"] >= cur["limit_s"]:
        _advance(db, user, s, expired=True)


def _advance(db: Session, user: User, s: ExamSession, *, expired: bool) -> None:
    t = {**s.config["timer"], "sections": [dict(x) for x in s.config["timer"]["sections"]]}
    cur = t["sections"][t["current"]]
    cur["status"] = "done"
    cur["used_s"] = min(cur["used_s"], cur["limit_s"])
    if t["current"] + 1 >= len(t["sections"]):
        t["last_tick"] = None
        _save(s, t)
        submit(db, user, s, expired=expired)
        return
    t["current"] += 1
    t["sections"][t["current"]]["status"] = "active"
    t["last_tick"] = datetime.now(UTC).isoformat()
    _save(s, t)


def next_section(db: Session, user: User, s: ExamSession) -> None:
    if not is_v2(s):
        raise _err(422, "not_sectioned", "Sesi ini tidak memakai timer per bagian.")
    if s.status != ExamStatus.IN_PROGRESS:
        raise _err(409, "session_closed", "Ujian ini sudah selesai")
    tick(db, user, s)
    if s.status == ExamStatus.IN_PROGRESS:
        _advance(db, user, s, expired=False)


def current_key(s: ExamSession) -> str | None:
    if not is_v2(s):
        return None
    t = s.config["timer"]
    return t["sections"][t["current"]]["key"]


def timer_out(s: ExamSession) -> TimerOut | None:
    if not is_v2(s):
        return None
    t = s.config["timer"]
    now = datetime.now(UTC)
    running = s.status == ExamStatus.IN_PROGRESS
    secs = []
    for x in t["sections"]:
        used = _live_used(t, x, now) if running else x["used_s"]
        secs.append(TimerSectionOut(key=x["key"], title=x["title"], categories=x["categories"], limit_s=x["limit_s"],
                                    used_s=round(used, 1), remaining_s=max(0, int(x["limit_s"] - used)),
                                    status=x["status"] if running else "done"))
    return TimerOut(status=s.status.value, current=t["current"],
                    remaining_seconds=secs[t["current"]].remaining_s if running else None, sections=secs)


# ------------------------------------------------------------------ penilaian

def estimate(db: Session, s: ExamSession, answers: dict[uuid.UUID, UserAnswer]) -> dict:
    level = s.config["level"]
    cats = {b["category"]: b for b in _breakdown(db, s, answers)}
    sections = []
    for key, title, sc_cats, mx, mn in bp.SCORING[level]:
        total = sum(cats.get(c.value, {}).get("total", 0) for c in sc_cats)
        correct = sum(cats.get(c.value, {}).get("correct", 0) for c in sc_cats)
        tested = total > 0
        scaled = round(correct / total * mx) if tested else None
        sections.append({"key": key, "section": title, "total": total, "correct": correct, "tested": tested,
                         "max": mx, "min": mn, "scaled_estimate": scaled,
                         "meets_min": bool(tested and scaled >= mn), "meets_sectional_19": bool(tested and scaled >= mn)})
    all_tested = all(x["tested"] for x in sections)
    total_est = sum(x["scaled_estimate"] or 0 for x in sections)
    pass_total = bp.PASS_TOTAL[level]
    if any(x["tested"] and not x["meets_min"] for x in sections):
        verdict = "fail"
    elif all_tested:
        verdict = "pass" if total_est >= pass_total else "fail"
    else:
        verdict = "undetermined"
    acc = [(b["correct"] / b["total"], b["category"]) for b in cats.values() if b["total"]]
    acc.sort()
    weakest = acc[0][1] if acc else None
    recs = []
    for ratio, c in acc:
        if ratio < 0.7 and c in REC:
            title, detail, href = REC[c]
            recs.append({"category": c, "title": title, "detail": detail, "href": href,
                         "accuracy_pct": round(ratio * 100)})
    return {
        "version": VERSION, "level": level, "sections": sections, "total_estimate": total_est,
        "total_max": bp.TOTAL_MAX if all_tested else sum(x["max"] for x in sections if x["tested"]),
        "pass_total": pass_total, "all_sections_tested": all_tested, "verdict": verdict, "weakest_category": weakest,
        "recommendations": recs,
        # kunci lama, agar tampilan dan analytics lama tetap terbaca
        "max_per_section": 60, "official_pass_total": pass_total,
        "official_sectional_min": 19, "listening_tested": any(x["key"] == "listening" and x["tested"] for x in sections),
        "disclaimer": bp.DISCLAIMER,
    }


def analyze(db: Session, user: User, s: ExamSession) -> None:
    from app.services.ai_service import _call
    if not is_v2(s) or s.status == ExamStatus.IN_PROGRESS or not s.estimated_result:
        raise _err(409, "not_ready", "Analisis AI tersedia setelah ujian selesai.")
    if s.status == ExamStatus.ABANDONED:
        raise _err(409, "abandoned", "Ujian ditinggalkan, tidak ada hasil untuk dianalisis.")
    answers = _answers(db, s)
    rows = db.execute(select(ExamSessionQuestion.question_id, Question.category, Question.question_type, Question.stem_ja)
                      .join(Question, Question.id == ExamSessionQuestion.question_id)
                      .where(ExamSessionQuestion.session_id == s.id).order_by(ExamSessionQuestion.position)).all()
    wrong = [{"category": c.value, "question_type": qt, "stem": stem or "", "unanswered": qid not in answers}
             for qid, c, qt, stem in rows if qid not in answers or not answers[qid].is_correct]
    content = analysis_prompt(s.config["level"], s.estimated_result, _breakdown(db, s, answers), wrong)
    res, usage = _call(db, user, system=ANALYSIS_SYSTEM, content=content, schema=MockAnalysis,
                       prompt_version=MOCK_ANALYSIS_VERSION, purpose="mock_analysis")
    s.estimated_result = {**s.estimated_result, "ai": {**res.model_dump(), "model": usage.model,
                                                       "generated_at": datetime.now(UTC).isoformat()}}
