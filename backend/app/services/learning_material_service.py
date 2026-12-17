"""Learning Materials: materi belajar dari file nyata di Document Import dan Media Library.

Prinsip:
- Isi materi tidak pernah disalin. Soal, teks halaman, dan transkrip dibaca langsung dari tabel sumber
  (questions, extraction_jobs.pages, transcripts / media_assets.transcript_segments). File tetap di object storage.
- Registrasi idempotent: satu baris learning_materials per dokumen / file media (UNIQUE + ON CONFLICT DO NOTHING).
  Dipanggil saat upload selesai dan saat daftar dibuka, jadi retry tidak pernah membuat duplikat.
- Level JLPT hanya dari konfirmasi user atau level folder (media_folders.jlpt_level). Tidak pernah ditebak dari nama
  file. Materi tanpa level tampil sebagai Unassigned.
- Visibilitas (Content Studio): pemilik melihat materinya sendiri (kecuali archived); user lain hanya melihat materi
  publish_status = published, baca-saja. Progres/catatan user non-pemilik disimpan di learning_material_user_states.
- Paket multi-file: file tambahan (learning_material_assets) ikut dihitung soal dan dibuka di workspace, dan tidak
  tampil lagi sebagai materi terpisah di Learning Center.
- Status dihitung dari isi yang benar-benar ada. Upload sukses belum berarti Ready: Ready berarti ada soal dengan
  kunci jawaban, teks halaman hasil ekstraksi, atau transkrip yang bisa dipelajari.
"""
import re
import uuid
from collections import Counter
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import (
    Document, ExamSession, ExtractionJob, MediaAsset, MediaFolder, Question, Transcript,
    TranscriptionJob, TranscriptSegment, TranscriptTopic, User,
)
from app.models.enums import (
    ExamKind, ExamStatus, ImportTarget, JobStatus, MediaKind, PracticeMode, TranscriptionStatus, VerificationStatus,
)
from app.models.learning_material import LearningMaterial, LearningMaterialAsset, LearningMaterialUserState
from app.schemas.learning_materials import (
    MaterialDetail, MaterialListOut, MaterialOut, MaterialPatch, PackageFile, ReaderPage, TranscriptLine,
    TranscriptSection, VocabItem,
)
from app.services import audit
from app.services.question_service import visible_clause

LEARNABLE_MEDIA = (MediaKind.AUDIO, MediaKind.VIDEO)
JOB_ACTIVE = {JobStatus.QUEUED, JobStatus.EXTRACTING, JobStatus.DETECTING, JobStatus.STRUCTURING, JobStatus.ENRICHING}
TRX_ACTIVE = {TranscriptionStatus.QUEUED, TranscriptionStatus.EXTRACTING, TranscriptionStatus.TRANSCRIBING,
              TranscriptionStatus.SEGMENTING}
MAX_SESSION_QUESTIONS = 200
SECTION_LINES = 12
PROGRESS_KEYS = {"view": str, "position": int, "total": int, "session_id": str}


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


# ------------------------------------------------------------------ registrasi (idempotent)

def register_document(db: Session, doc: Document) -> None:
    db.execute(insert(LearningMaterial).values(id=uuid.uuid4(), owner_id=doc.owner_id, source_kind="document",
                                               document_id=doc.id).on_conflict_do_nothing())


def register_media(db: Session, asset: MediaAsset) -> None:
    if asset.kind not in LEARNABLE_MEDIA:
        return
    db.execute(insert(LearningMaterial).values(id=uuid.uuid4(), owner_id=asset.owner_id, source_kind="media",
                                               media_asset_id=asset.id).on_conflict_do_nothing())


def sync(db: Session, user: User) -> None:
    """Pastikan setiap dokumen aktif dan audio/video milik user punya baris materi (untuk file lama / retry)."""
    missing_docs = select(Document.id).where(
        Document.owner_id == user.id, Document.deleted_at.is_(None),
        ~select(LearningMaterial.id).where(LearningMaterial.document_id == Document.id).exists())
    for did in db.scalars(missing_docs):
        db.execute(insert(LearningMaterial).values(id=uuid.uuid4(), owner_id=user.id, source_kind="document",
                                                   document_id=did).on_conflict_do_nothing())
    missing_media = select(MediaAsset.id).where(
        MediaAsset.owner_id == user.id, MediaAsset.kind.in_(LEARNABLE_MEDIA),
        ~select(LearningMaterial.id).where(LearningMaterial.media_asset_id == MediaAsset.id).exists())
    for mid in db.scalars(missing_media):
        db.execute(insert(LearningMaterial).values(id=uuid.uuid4(), owner_id=user.id, source_kind="media",
                                                   media_asset_id=mid).on_conflict_do_nothing())
    db.flush()


# ------------------------------------------------------------------ pembacaan sumber

def _folders(db: Session, user: User, owner_ids: set[uuid.UUID] | None = None) -> dict[uuid.UUID, MediaFolder]:
    owners = {user.id} | (owner_ids or set())
    return {f.id: f for f in db.scalars(select(MediaFolder).where(MediaFolder.owner_id.in_(owners)))}


def _folder_path(folders: dict[uuid.UUID, MediaFolder], fid: uuid.UUID | None) -> str | None:
    if fid is None or fid not in folders:
        return None
    names, cur, seen = [], folders.get(fid), set()
    while cur is not None and cur.id not in seen:
        seen.add(cur.id)
        names.insert(0, cur.name)
        cur = folders.get(cur.parent_id) if cur.parent_id else None
    return " / ".join(names)


def _gradable_clause(user: User, include_unverified: bool):
    from app.services.practice_service import _gradable
    return _gradable(user, include_unverified)


def _file_type(mime: str, kind: MediaKind | None = None) -> str:
    if kind == MediaKind.VIDEO:
        return "video"
    if kind == MediaKind.AUDIO:
        return "audio"
    if mime == "application/pdf":
        return "pdf"
    if mime.startswith("image/"):
        return "image"
    return "document"


PAGE_MARK = re.compile(r"^\[\[HALAMAN (\d+)\]\]\s*$", re.M)


def _units_text(job: ExtractionJob | None) -> list[ReaderPage]:
    """Teks per halaman dari unit ekstraksi. Penanda [[HALAMAN n]] dari document_reader dipakai sebagai batas halaman."""
    if job is None:
        return []
    out = []
    for u in job.pages or []:
        text = (u.get("text") or "").strip()
        if not text:
            continue
        pages = u.get("pages") or []
        parts = PAGE_MARK.split(text)
        # parts = [sebelum penanda pertama, n1, teks1, n2, teks2, ...]
        head = parts[0].strip()
        if head:
            out.append(ReaderPage(page=pages[0] if pages else None, text=head))
        for i in range(1, len(parts) - 1, 2):
            body = parts[i + 1].strip()
            if body:
                out.append(ReaderPage(page=int(parts[i]), text=body))
    return out


class _Facts:
    """Fakta isi per materi, dikumpulkan dengan sedikit query untuk banyak materi sekaligus."""

    def __init__(self, db: Session, user: User, mats: list[LearningMaterial], include_unverified: bool):
        self.user_id = user.id
        mids = [m.id for m in mats]
        # File paket (selain sumber utama) per materi
        self.pkg: dict[uuid.UUID, list[LearningMaterialAsset]] = {}
        if mids:
            for la in db.scalars(select(LearningMaterialAsset).where(LearningMaterialAsset.material_id.in_(mids))
                                 .order_by(LearningMaterialAsset.position, LearningMaterialAsset.created_at)):
                self.pkg.setdefault(la.material_id, []).append(la)
        # Progres user pada materi milik orang lain
        others = [m.id for m in mats if m.owner_id != user.id]
        self.states: dict[uuid.UUID, LearningMaterialUserState] = {}
        if others:
            self.states = {st.material_id: st for st in db.scalars(select(LearningMaterialUserState).where(
                LearningMaterialUserState.user_id == user.id, LearningMaterialUserState.material_id.in_(others)))}
        pkg_all = [la for las in self.pkg.values() for la in las]
        doc_ids = list({m.document_id for m in mats if m.document_id} | {la.document_id for la in pkg_all if la.document_id})
        media_ids = list({m.media_asset_id for m in mats if m.media_asset_id}
                         | {la.media_asset_id for la in pkg_all if la.media_asset_id})
        self.docs = {d.id: d for d in db.scalars(select(Document).where(Document.id.in_(doc_ids)))} if doc_ids else {}
        self.assets = {a.id: a for a in db.scalars(select(MediaAsset).where(MediaAsset.id.in_(media_ids)))} \
            if media_ids else {}
        base = [visible_clause(user.id), Question.verification_status != VerificationStatus.REJECTED]
        grad = _gradable_clause(user, include_unverified)

        def per(col, ids, *extra):
            if not ids:
                return {}
            return dict(db.execute(select(col, func.count()).where(col.in_(ids), *base, *extra).group_by(col)).all())

        self.q_doc, self.g_doc = per(Question.source_document_id, doc_ids), per(Question.source_document_id, doc_ids, grad)
        self.q_media, self.g_media = per(Question.audio_asset_id, media_ids), per(Question.audio_asset_id, media_ids, grad)
        self.cc_doc = self._cat_counts(db, Question.source_document_id, doc_ids, base)
        self.cc_media = self._cat_counts(db, Question.audio_asset_id, media_ids, base)
        self.gc_doc = self._cat_counts(db, Question.source_document_id, doc_ids, [*base, grad])
        self.gc_media = self._cat_counts(db, Question.audio_asset_id, media_ids, [*base, grad])
        self.cat_doc = self._top(self.cc_doc)
        self.cat_media = self._top(self.cc_media)
        # Job ekstraksi: terbaru (status) dan yang punya teks halaman (reader)
        self.job_latest: dict[uuid.UUID, ExtractionJob] = {}
        self.job_text: dict[uuid.UUID, int] = {}
        self.job_grammar: set[uuid.UUID] = set()
        if doc_ids:
            for j in db.scalars(select(ExtractionJob).where(ExtractionJob.document_id.in_(doc_ids))
                                .order_by(ExtractionJob.created_at.desc())):
                if j.target == ImportTarget.QUESTIONS:
                    self.job_latest.setdefault(j.document_id, j)
                else:
                    self.job_grammar.add(j.document_id)
                if j.document_id not in self.job_text:
                    n = len(_units_text(j))
                    if n:
                        self.job_text[j.document_id] = n
        # Transkrip: job worker (tabel transcripts) atau transkrip AI di media_assets.transcript_segments
        self.trx_latest: dict[uuid.UUID, TranscriptionJob] = {}
        self.trx_done: set[uuid.UUID] = set()
        if media_ids:
            for j in db.scalars(select(TranscriptionJob).where(TranscriptionJob.media_id.in_(media_ids))
                                .order_by(TranscriptionJob.created_at.desc())):
                self.trx_latest.setdefault(j.media_id, j)
            self.trx_done = set(db.scalars(
                select(Transcript.media_id).where(Transcript.media_id.in_(media_ids))
                .where(select(TranscriptSegment.id).where(TranscriptSegment.transcript_id == Transcript.id).exists())))

    @staticmethod
    def _cat_counts(db, col, ids, where) -> dict[uuid.UUID, dict[str, int]]:
        """Jumlah soal nyata per kategori internal untuk tiap file sumber."""
        if not ids:
            return {}
        out: dict[uuid.UUID, dict[str, int]] = {}
        for sid, cat, n in db.execute(select(col, Question.category, func.count()).where(col.in_(ids), *where)
                                      .group_by(col, Question.category)):
            out.setdefault(sid, {})[cat.value if hasattr(cat, "value") else str(cat)] = n
        return out

    @staticmethod
    def _top(counts: dict[uuid.UUID, dict[str, int]]) -> dict[uuid.UUID, str]:
        return {sid: max(c.items(), key=lambda kv: kv[1])[0] for sid, c in counts.items() if c}

    def category_counts(self, m: LearningMaterial, *, gradable: bool) -> dict[str, int]:
        """Jumlah soal per kategori untuk satu materi (sumber utama + file paket). Dari record soal yang tersimpan."""
        cd, cm = (self.gc_doc, self.gc_media) if gradable else (self.cc_doc, self.cc_media)
        parts = [cd.get(m.document_id, {})] if m.document_id else [cm.get(m.media_asset_id, {})]
        for la in self.pkg.get(m.id, []):
            parts.append(cd.get(la.document_id, {}) if la.document_id else cm.get(la.media_asset_id, {}))
        total: dict[str, int] = {}
        for p in parts:
            for k, v in p.items():
                total[k] = total.get(k, 0) + v
        return total


def _status_document(f: _Facts, doc: Document) -> tuple[str, str | None, list[str], int, int, str | None]:
    qn, gn = f.q_doc.get(doc.id, 0), f.g_doc.get(doc.id, 0)
    text_units = f.job_text.get(doc.id, 0)
    views = (["quiz"] if gn else []) + (["reader"] if text_units else [])
    job = f.job_latest.get(doc.id)
    category = f.cat_doc.get(doc.id) or ("grammar" if doc.id in f.job_grammar else None)
    if views:
        return "ready", None, views, qn, gn, category
    if job is not None and job.status in JOB_ACTIVE:
        return "processing", "Document is still being processed in Document Import.", [], qn, gn, category
    if job is not None and job.status == JobStatus.FAILED:
        return "failed", job.error_message or "Processing failed in Document Import.", [], qn, gn, category
    if qn or (job is not None and job.status == JobStatus.AWAITING_REVIEW):
        return ("needs_review", "Questions are waiting for review or a verified answer key in Document Import.",
                [], qn, gn, category)
    return "not_processed", "No extracted text or questions yet. Process this file in Document Import.", [], qn, gn, category


def _status_media(f: _Facts, a: MediaAsset) -> tuple[str, str | None, list[str], int, int, str | None]:
    qn, gn = f.q_media.get(a.id, 0), f.g_media.get(a.id, 0)
    has_trx = a.id in f.trx_done or bool(a.transcript_segments)
    views = (["quiz"] if gn else []) + (["transcript"] if has_trx else [])
    job = f.trx_latest.get(a.id)
    category = f.cat_media.get(a.id) or "listening"
    if views:
        return "ready", None, views, qn, gn, category
    if job is not None and job.status in TRX_ACTIVE:
        return "processing", job.stage_message or "Transcription is running.", [], qn, gn, category
    if job is not None and job.status == TranscriptionStatus.FAILED:
        return "failed", job.error_message or "Transcription failed.", [], qn, gn, category
    if qn:
        return "needs_review", "Questions from this audio do not have a verified answer key yet.", [], qn, gn, category
    return "not_processed", "No transcript or questions yet. Transcribe it in Media Library.", [], qn, gn, category


def _out(m: LearningMaterial, f: _Facts, folders: dict[uuid.UUID, MediaFolder]) -> MaterialOut | None:
    out = _out_base(m, f, folders)
    if out is None:
        return None
    # Soal dari file paket (mis. PDF soal untuk audio) ikut dihitung; sumber utama tetap menentukan status proses.
    extra_q = extra_g = 0
    for la in f.pkg.get(m.id, []):
        if la.document_id:
            extra_q += f.q_doc.get(la.document_id, 0)
            extra_g += f.g_doc.get(la.document_id, 0)
        else:
            extra_q += f.q_media.get(la.media_asset_id, 0)
            extra_g += f.g_media.get(la.media_asset_id, 0)
    upd: dict = {"package_count": len(f.pkg.get(m.id, []))}
    if extra_q or extra_g:
        upd.update(question_count=out.question_count + extra_q, gradable_count=out.gradable_count + extra_g)
        if extra_g and "quiz" not in out.views:
            upd.update(views=["quiz", *out.views], status="ready", status_reason=None)
    if m.owner_id != f.user_id:
        st = f.states.get(m.id)
        p = (st.progress if st else None) or {}
        upd.update(owned=False, last_opened_at=st.last_opened_at if st else None,
                   progress_position=p.get("position") if isinstance(p.get("position"), int) else None,
                   progress_total=p.get("total") if isinstance(p.get("total"), int) else None)
    return out.model_copy(update=upd)


def _out_base(m: LearningMaterial, f: _Facts, folders: dict[uuid.UUID, MediaFolder]) -> MaterialOut | None:
    if m.document_id:
        doc = f.docs.get(m.document_id)
        if doc is None or doc.deleted_at is not None:
            return None
        st, reason, views, qn, gn, cat = _status_document(f, doc)
        title, fid, mime = doc.original_filename, doc.folder_id, doc.mime_type
        ftype, pages, dur, src_id, src_updated = _file_type(mime), doc.page_count, None, doc.id, doc.updated_at
    else:
        a = f.assets.get(m.media_asset_id)
        if a is None:
            return None
        st, reason, views, qn, gn, cat = _status_media(f, a)
        title, fid, mime = a.title, a.folder_id, a.mime_type
        ftype, pages, dur, src_id, src_updated = _file_type(mime, a.kind), None, a.duration_seconds, a.id, a.updated_at
    folder_level = folders[fid].jlpt_level if fid and fid in folders else None
    level = m.jlpt_level or folder_level
    p = m.progress or {}
    if m.title:
        title = m.title
    if m.category:
        cat = m.category
    return MaterialOut(
        publish_status=m.publish_status, description=m.description, source_note=m.source_note,
        id=m.id, title=title, source=m.source_kind, source_id=src_id, file_type=ftype, mime_type=mime, folder_id=fid,
        folder_path=_folder_path(folders, fid), jlpt_level=level,
        level_source="user" if m.jlpt_level else ("folder" if folder_level else None), folder_level=folder_level,
        category=cat, status=st, status_reason=reason, views=views, question_count=qn, gradable_count=gn,
        page_count=pages, duration_seconds=dur,
        progress_position=p.get("position") if isinstance(p.get("position"), int) else None,
        progress_total=p.get("total") if isinstance(p.get("total"), int) else None,
        updated_at=max(m.updated_at, src_updated), last_opened_at=m.last_opened_at,
    )


def list_materials(db: Session, user: User, *, level: str | None = None, category: str | None = None,
                   q: str | None = None, status: str | None = None, include_unverified: bool = False) -> MaterialListOut:
    sync(db, user)
    mats = visible_materials(db, user)
    folders = _folders(db, user, {m.owner_id for m in mats})
    facts = _Facts(db, user, mats, include_unverified)
    rows = [o for o in (_out(m, facts, folders) for m in mats) if o is not None]
    # Penghitung level dan kategori dihitung sebelum filter level/kategori agar dropdown selalu lengkap
    needle = (q or "").strip().lower()
    if needle:
        rows = [r for r in rows if needle in r.title.lower() or needle in (r.folder_path or "").lower()]
    if status:
        rows = [r for r in rows if r.status == status]
    by_level = Counter(str(r.jlpt_level) for r in rows if r.jlpt_level)
    unassigned = sum(1 for r in rows if not r.jlpt_level)
    if level == "unassigned":
        rows = [r for r in rows if not r.jlpt_level]
    elif level and level.isdigit():
        rows = [r for r in rows if r.jlpt_level == int(level)]
    by_category = Counter(r.category for r in rows if r.category)
    if category:
        rows = [r for r in rows if r.category == category]
    order = {"ready": 0, "needs_review": 1, "processing": 2, "not_processed": 3, "failed": 4}
    rows.sort(key=lambda r: (order[r.status], -(r.last_opened_at or r.updated_at).timestamp()))
    return MaterialListOut(items=rows, total=len(rows), by_level=dict(by_level), unassigned=unassigned,
                           by_category=dict(by_category))


def _package_children():
    """Sumber file yang sudah menjadi file tambahan di paket lain: tidak ditampilkan sebagai materi terpisah."""
    # Pakai EXISTS (bukan IN) supaya kolom NULL tidak membuat seluruh kondisi bernilai NULL
    return or_(
        select(LearningMaterialAsset.id).where(LearningMaterialAsset.document_id == LearningMaterial.document_id).exists(),
        select(LearningMaterialAsset.id).where(
            LearningMaterialAsset.media_asset_id == LearningMaterial.media_asset_id).exists())


def visible_materials(db: Session, user: User) -> list[LearningMaterial]:
    """Learning Center: materi milik sendiri (bukan archived) + materi published milik orang lain."""
    return list(db.scalars(select(LearningMaterial).where(
        or_(
            (LearningMaterial.owner_id == user.id) & (LearningMaterial.publish_status != "archived"),
            LearningMaterial.publish_status == "published",
        ),
        ~_package_children())))


def own(db: Session, user: User, mid: uuid.UUID) -> LearningMaterial:
    """Materi yang boleh dibuka user: miliknya sendiri, atau materi published (baca-saja). Selain itu 404 (anti-IDOR)."""
    m = db.get(LearningMaterial, mid)
    if m is None or (m.owner_id != user.id and m.publish_status != "published"):
        raise _err(404, "not_found", "Learning material not found")
    return m


def _state(db: Session, user: User, m: LearningMaterial):
    """Tempat menyimpan progres/catatan: baris materi untuk pemilik, learning_material_user_states untuk user lain."""
    if m.owner_id == user.id:
        return m
    db.execute(insert(LearningMaterialUserState).values(user_id=user.id, material_id=m.id).on_conflict_do_nothing())
    return db.get(LearningMaterialUserState, (user.id, m.id))


def _material_out(db: Session, user: User, m: LearningMaterial, include_unverified: bool = False) -> MaterialOut:
    out = _out(m, _Facts(db, user, [m], include_unverified), _folders(db, user, {m.owner_id}))
    if out is None:
        raise _err(404, "not_found", "The source file of this material was deleted")
    return out


# ------------------------------------------------------------------ isi workspace

def _sections_from_transcript(db: Session, asset: MediaAsset) -> list[TranscriptSection]:
    tr = db.scalar(select(Transcript).where(Transcript.media_id == asset.id).order_by(Transcript.created_at.desc()).limit(1))
    lines: list[TranscriptLine] = []
    topics: list[TranscriptTopic] = []
    if tr is not None:
        lines = [TranscriptLine(start=s.start_time, end=s.end_time, text=s.text) for s in db.scalars(
            select(TranscriptSegment).where(TranscriptSegment.transcript_id == tr.id)
            .order_by(TranscriptSegment.sequence_number))]
        topics = list(db.scalars(select(TranscriptTopic).where(TranscriptTopic.transcript_id == tr.id)
                                 .order_by(TranscriptTopic.sequence_number)))
    if not lines and asset.transcript_segments:
        for s in asset.transcript_segments:
            try:
                start, end = float(s.get("start") or 0), float(s.get("end") or s.get("start") or 0)
            except (TypeError, ValueError):
                continue
            text = (s.get("text_ja") or s.get("text") or "").strip()
            if text:
                lines.append(TranscriptLine(start=start, end=max(start, end), text=text))
    if not lines:
        return []
    if topics:
        out = []
        for t in topics:
            ls = [x for x in lines if t.start_time <= x.start < t.end_time or (x.start == t.end_time == x.end)]
            if ls:
                out.append(TranscriptSection(title=t.title, start=t.start_time, end=t.end_time, summary=t.summary or None,
                                             lines=ls))
        if out:
            return out
    # Tanpa topik: potong per beberapa baris agar navigator tetap rapi. Judul = rentang waktu (bukan karangan).
    out = []
    for i in range(0, len(lines), SECTION_LINES):
        chunk = lines[i:i + SECTION_LINES]
        out.append(TranscriptSection(title=f"Part {i // SECTION_LINES + 1}", start=chunk[0].start, end=chunk[-1].end,
                                     lines=chunk))
    return out


def _vocab(asset: MediaAsset | None) -> list[VocabItem]:
    out = []
    for v in (asset.transcript_vocab or []) if asset is not None else []:
        if isinstance(v, dict) and v.get("word"):
            out.append(VocabItem(word=str(v["word"]), reading=v.get("reading"), meaning=v.get("meaning_id") or v.get("meaning")))
    return out


def _active_session(db: Session, user: User, m: LearningMaterial) -> ExamSession | None:
    return db.scalar(select(ExamSession).where(
        ExamSession.user_id == user.id, ExamSession.status == ExamStatus.IN_PROGRESS,
        ExamSession.config["material_id"].astext == str(m.id)).order_by(ExamSession.started_at.desc()).limit(1))


def detail(db: Session, user: User, mid: uuid.UUID, include_unverified: bool = False) -> MaterialDetail:
    m = own(db, user, mid)
    st = _state(db, user, m)
    st.last_opened_at = datetime.now(UTC)
    db.flush()
    base = _material_out(db, user, m, include_unverified)
    pages: list[ReaderPage] = []
    sections: list[TranscriptSection] = []
    asset = db.get(MediaAsset, m.media_asset_id) if m.media_asset_id else None
    if m.document_id and "reader" in base.views:
        for j in db.scalars(select(ExtractionJob).where(ExtractionJob.document_id == m.document_id)
                            .order_by(ExtractionJob.created_at.desc())):
            pages = _units_text(j)
            if pages:
                break
    if asset is not None and "transcript" in base.views:
        sections = _sections_from_transcript(db, asset)
    sess = _active_session(db, user, m)
    return MaterialDetail(**base.model_dump(), notes=st.notes, progress=st.progress or {}, pages=pages,
                          sections=sections, vocabulary=_vocab(asset), media_asset_id=m.media_asset_id,
                          document_id=m.document_id, active_session_id=sess.id if sess else None,
                          package=package_files(db, m))


def package_files(db: Session, m: LearningMaterial) -> list[PackageFile]:
    """Sumber utama + file paket, tanpa path storage (hanya id untuk dibuka lewat endpoint yang memeriksa izin)."""
    out: list[PackageFile] = []
    links = [(None, "primary", m.document_id, m.media_asset_id)] + [
        (la.id, la.role, la.document_id, la.media_asset_id) for la in db.scalars(
            select(LearningMaterialAsset).where(LearningMaterialAsset.material_id == m.id)
            .order_by(LearningMaterialAsset.position, LearningMaterialAsset.created_at))]
    for link_id, role, did, aid in links:
        if did:
            d = db.get(Document, did)
            if d is None or d.deleted_at is not None:
                continue
            out.append(PackageFile(link_id=link_id, source="document", file_id=d.id, role=role, title=d.original_filename,
                                   file_type=_file_type(d.mime_type), mime_type=d.mime_type, size_bytes=d.size_bytes,
                                   page_count=d.page_count))
        elif aid:
            a = db.get(MediaAsset, aid)
            if a is None:
                continue
            out.append(PackageFile(link_id=link_id, source="media", file_id=a.id, role=role, title=a.title,
                                   file_type=_file_type(a.mime_type, a.kind), mime_type=a.mime_type,
                                   size_bytes=a.size_bytes, duration_seconds=a.duration_seconds))
    return out


def patch(db: Session, user: User, mid: uuid.UUID, body: MaterialPatch) -> LearningMaterial:
    m = own(db, user, mid)
    fields = body.model_fields_set
    if "jlpt_level" in fields and m.owner_id != user.id:
        raise _err(403, "forbidden", "The JLPT level of a published material is set by the admin in Content Studio")
    st = _state(db, user, m)
    if "jlpt_level" in fields:
        m.jlpt_level = body.jlpt_level
        audit.record(db, "learning_material.level_confirmed", user.id, "learning_material", str(m.id),
                     meta={"level": body.jlpt_level})
    if "notes" in fields:
        st.notes = (body.notes or "").strip() or None
    if "progress" in fields and body.progress is not None:
        clean = {k: v for k, v in body.progress.items() if k in PROGRESS_KEYS and isinstance(v, PROGRESS_KEYS[k])}
        st.progress = {**(st.progress or {}), **clean}
    db.flush()
    return m


def start_session(db: Session, user: User, mid: uuid.UUID, *, include_unverified: bool, restart: bool) -> tuple[ExamSession, bool]:
    """Sesi belajar (mode Learning, umpan balik langsung) berisi soal materi ini, urut sesuai sumber.
    Memakai mesin sesi Practice yang sama, jadi soal tidak digandakan. Sesi yang masih berjalan dilanjutkan."""
    m = own(db, user, mid)
    if not restart:
        cur = _active_session(db, user, m)
        if cur is not None:
            return cur, True
    src = Question.source_document_id == m.document_id if m.document_id else Question.audio_asset_id == m.media_asset_id
    pkg = list(db.scalars(select(LearningMaterialAsset).where(LearningMaterialAsset.material_id == m.id)))
    pdocs = [la.document_id for la in pkg if la.document_id]
    pmedia = [la.media_asset_id for la in pkg if la.media_asset_id]
    if pdocs:
        src = or_(src, Question.source_document_id.in_(pdocs))
    if pmedia:
        src = or_(src, Question.audio_asset_id.in_(pmedia))
    ids = list(db.scalars(select(Question.id).where(src, _gradable_clause(user, include_unverified))
                          .order_by(Question.audio_start_ms.asc().nulls_last(), Question.source_page.asc().nulls_last(),
                                    Question.code).limit(MAX_SESSION_QUESTIONS)))
    if not ids:
        raise _err(422, "no_questions", "This material has no questions with an answer key yet.")
    title = _material_out(db, user, m, include_unverified).title
    if restart:
        for old in db.scalars(select(ExamSession).where(
                ExamSession.user_id == user.id, ExamSession.status == ExamStatus.IN_PROGRESS,
                ExamSession.config["material_id"].astext == str(m.id))):
            old.status = ExamStatus.ABANDONED
    s = ExamSession(user_id=user.id, kind=ExamKind.PRACTICE, mode=PracticeMode.LEARNING, status=ExamStatus.IN_PROGRESS,
                    config={"material_id": str(m.id), "title": f"Material: {title}"[:160],
                            "filters": {"include_unverified_keys": include_unverified}, "requested": len(ids)},
                    total_questions=len(ids))
    from app.services.practice_service import _store
    s = _store(db, user, s, ids)
    st = _state(db, user, m)
    st.progress = {**(st.progress or {}), "view": "quiz", "session_id": str(s.id), "position": 0, "total": len(ids)}
    db.flush()
    return s, False

