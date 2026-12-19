"""Layanan API transkripsi Media Library: membuat job, status, hasil, edit, gabung/pisah topik, retry, batal.

API hanya mengantrekan job. Pemrosesan berat (FFmpeg, faster-whisper, embedding) dikerjakan worker di luar
Vercel (app.worker) yang membaca tabel transcription_jobs. Hak akses mengikuti Media Library: hanya pemilik
file media yang bisa membuat, melihat, dan mengedit transkripnya.
"""
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import (
    MediaAsset, TopicSegment, Transcript, TranscriptionJob, TranscriptSegment, TranscriptTopic, User,
)
from app.models.enums import TRANSCRIPTION_ACTIVE, MediaKind, TranscriptionStatus
from app.schemas.transcription import (
    SegmentOut, TopicOut, TopicPatch, TranscriptionCreate, TranscriptionJobOut, TranscriptOut,
)
from app.services import transcript_text as tt
from app.services.media_service import own_asset

TRANSCRIBABLE = (MediaKind.AUDIO, MediaKind.VIDEO)


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _now() -> datetime:
    return datetime.now(UTC)


# ------------------------------------------------------------------ jobs

def worker_last_seen(db: Session) -> datetime | None:
    return db.scalar(select(func.max(TranscriptionJob.heartbeat_at)).where(
        TranscriptionJob.heartbeat_at > _now() - timedelta(days=7)))


def own_job(db: Session, user: User, job_id: uuid.UUID) -> TranscriptionJob:
    j = db.get(TranscriptionJob, job_id)
    if j is None or j.user_id != user.id:
        raise _err(404, "transcription_not_found", "Transkripsi tidak ditemukan")
    # media harus tetap milik user (otorisasi yang sama dengan Media Library)
    own_asset(db, user, j.media_id)
    return j


def job_out(db: Session, j: TranscriptionJob) -> TranscriptionJobOut:
    out = TranscriptionJobOut.model_validate(j)
    out.transcript_id = db.scalar(select(Transcript.id).where(Transcript.job_id == j.id))
    if j.status == TranscriptionStatus.QUEUED:
        out.queue_position = (db.scalar(select(func.count()).select_from(TranscriptionJob).where(
            TranscriptionJob.status == TranscriptionStatus.QUEUED,
            TranscriptionJob.available_at <= j.available_at,
            TranscriptionJob.created_at < j.created_at)) or 0) + 1
        out.queued_seconds = max(0.0, (_now() - j.available_at).total_seconds())
    out.worker_last_seen = worker_last_seen(db)
    return out


def create_job(db: Session, user: User, body: TranscriptionCreate) -> tuple[TranscriptionJob, bool]:
    """(job, dibuat_baru). Bila media sudah punya job aktif, job itu dikembalikan (idempoten)."""
    media = own_asset(db, user, body.media_id)
    if media.kind not in TRANSCRIBABLE:
        raise _err(422, "not_transcribable", "Hanya file audio atau video yang bisa ditranskripsi")
    active = db.scalar(select(TranscriptionJob).where(
        TranscriptionJob.media_id == media.id, TranscriptionJob.status.in_(TRANSCRIPTION_ACTIVE)))
    if active is not None:
        return active, False
    j = TranscriptionJob(media_id=media.id, user_id=user.id, status=TranscriptionStatus.QUEUED, progress=0,
                         language=body.language, model_name=body.model, enable_topics=body.enable_topics,
                         stage_message="Menunggu worker", metrics={})
    db.add(j)
    try:
        db.flush()
    except IntegrityError:  # dua request bersamaan: indeks unik job aktif per media
        db.rollback()
        active = db.scalar(select(TranscriptionJob).where(
            TranscriptionJob.media_id == media.id, TranscriptionJob.status.in_(TRANSCRIPTION_ACTIVE)))
        if active is None:
            raise
        return active, False
    return j, True


def list_jobs(db: Session, user: User, media_id: uuid.UUID) -> list[TranscriptionJob]:
    own_asset(db, user, media_id)
    return list(db.scalars(select(TranscriptionJob).where(
        TranscriptionJob.media_id == media_id, TranscriptionJob.user_id == user.id)
        .order_by(TranscriptionJob.created_at.desc()).limit(20)))


def retry_job(db: Session, user: User, job_id: uuid.UUID) -> TranscriptionJob:
    j = own_job(db, user, job_id)
    if j.status not in (TranscriptionStatus.FAILED, TranscriptionStatus.CANCELLED):
        raise _err(409, "not_retryable", "Hanya job yang gagal atau dibatalkan yang bisa diulang")
    other = db.scalar(select(TranscriptionJob.id).where(
        TranscriptionJob.media_id == j.media_id, TranscriptionJob.status.in_(TRANSCRIPTION_ACTIVE)))
    if other is not None:
        raise _err(409, "job_active", "Media ini sedang diproses oleh job lain")
    j.status, j.progress, j.error_message = TranscriptionStatus.QUEUED, 0, None
    j.cancel_requested, j.completed_at, j.worker_id = False, None, None
    j.dispatched_at, j.last_dispatch_at = None, None
    j.attempts = 0  # retry manual memberi jatah percobaan baru
    j.available_at = _now()
    j.stage_message = "Diantrekan ulang"
    db.flush()
    return j


def cancel_job(db: Session, user: User, job_id: uuid.UUID) -> TranscriptionJob:
    j = own_job(db, user, job_id)
    if j.status not in TRANSCRIPTION_ACTIVE:
        raise _err(409, "not_cancellable", "Job ini sudah selesai")
    if j.status == TranscriptionStatus.QUEUED:
        j.status, j.completed_at, j.stage_message = TranscriptionStatus.CANCELLED, _now(), "Dibatalkan"
    else:
        j.cancel_requested = True  # worker berhenti di titik aman berikutnya
        j.stage_message = "Menunggu worker berhenti"
    db.flush()
    return j


# ------------------------------------------------------------------ hasil

def transcript_of(db: Session, user: User, job_id: uuid.UUID) -> Transcript:
    j = own_job(db, user, job_id)
    tr = db.scalar(select(Transcript).where(Transcript.job_id == j.id))
    if tr is None:
        raise _err(404, "transcript_not_ready", "Transkrip belum tersedia")
    return tr


def _segments(db: Session, tr: Transcript) -> list[TranscriptSegment]:
    return list(db.scalars(select(TranscriptSegment).where(TranscriptSegment.transcript_id == tr.id)
                           .order_by(TranscriptSegment.sequence_number)))


def _topics(db: Session, tr: Transcript) -> list[TranscriptTopic]:
    return list(db.scalars(select(TranscriptTopic).where(TranscriptTopic.transcript_id == tr.id)
                           .order_by(TranscriptTopic.sequence_number)))


def _topic_map(db: Session, tr: Transcript) -> dict[uuid.UUID, list[uuid.UUID]]:
    rows = db.execute(select(TopicSegment.topic_id, TopicSegment.segment_id)
                      .join(TranscriptTopic, TranscriptTopic.id == TopicSegment.topic_id)
                      .where(TranscriptTopic.transcript_id == tr.id).order_by(TopicSegment.sequence_number)).all()
    out: dict[uuid.UUID, list[uuid.UUID]] = {}
    for t, s in rows:
        out.setdefault(t, []).append(s)
    return out


def result_out(db: Session, tr: Transcript) -> TranscriptOut:
    seg_topic = {s: t for t, ss in _topic_map(db, tr).items() for s in ss}
    segs = []
    for s in _segments(db, tr):
        o = SegmentOut.model_validate(s)
        o.topic_id = seg_topic.get(s.id)
        segs.append(o)
    meta = tr.processing_metadata or {}
    return TranscriptOut(id=tr.id, job_id=tr.job_id, media_id=tr.media_id, language=tr.language,
                         full_text=tr.full_text, processing_metadata=meta,
                         created_at=tr.created_at, updated_at=tr.updated_at, segments=segs,
                         verified=bool(meta.get("verified_at")), verified_at=meta.get("verified_at"),
                         edited_segments=sum(1 for s in segs if s.original_text))


# ---------------------------------------------------------------- verifikasi manusia
VERIFIED_KEYS = ("verified_at", "verified_by")


def _clear_verified(tr: Transcript) -> None:
    meta = dict(tr.processing_metadata or {})
    if any(k in meta for k in VERIFIED_KEYS):
        for k in VERIFIED_KEYS:
            meta.pop(k, None)
        tr.processing_metadata = meta


def set_verified(db: Session, user: User, job_id: uuid.UUID, verified: bool) -> tuple[Transcript, bool]:
    """Tandai transkrip Whisper sudah diperiksa dan dikoreksi manusia. Transkrip terverifikasi menjadi skrip
    audio (media.transcript_ja), kecuali admin sudah menulis skrip sendiri. Kembalikan (transkrip, skrip_disalin)."""
    tr = transcript_of(db, user, job_id)
    meta = dict(tr.processing_metadata or {})
    copied = False
    if not verified:
        _clear_verified(tr)
        db.flush()
        return tr, copied
    meta["verified_at"] = _now().isoformat()
    meta["verified_by"] = str(user.id)
    tr.processing_metadata = meta
    a = db.get(MediaAsset, tr.media_id)
    if a is not None and a.transcript_origin != "user":
        segs = _segments(db, tr)
        a.transcript_segments = [{"start": s.start_time, "end": s.end_time, "speaker": None, "text_ja": s.text}
                                 for s in segs]
        a.transcript_ja = "\n".join(s.text for s in segs)[:20000]
        job = db.get(TranscriptionJob, tr.job_id)
        a.transcript_origin = "verified"
        a.transcript_model = f"whisper-{job.model_name if job else '?'}+koreksi"[:64]
        copied = True
    from app.services import audit
    audit.record(db, "transcript.verify", user_id=user.id, entity_type="transcript", entity_id=str(tr.id),
                 meta={"copied_to_media": copied})
    db.flush()
    return tr, copied


def topics_out(db: Session, tr: Transcript) -> list[TopicOut]:
    tmap = _topic_map(db, tr)
    out = []
    for t in _topics(db, tr):
        o = TopicOut.model_validate(t)
        o.segment_ids = tmap.get(t.id, [])
        out.append(o)
    return out


def _refresh_full_text(db: Session, tr: Transcript) -> None:
    tr.full_text = "\n".join(s.text for s in _segments(db, tr))
    tr.updated_at = _now()


def patch_segment(db: Session, user: User, job_id: uuid.UUID, segment_id: uuid.UUID, text: str) -> TranscriptSegment:
    tr = transcript_of(db, user, job_id)
    s = db.get(TranscriptSegment, segment_id)
    if s is None or s.transcript_id != tr.id:
        raise _err(404, "segment_not_found", "Segmen tidak ditemukan")
    if text != s.text:
        if s.original_text is None:
            s.original_text = s.text  # simpan teks asli model untuk audit
        elif text == s.original_text:
            s.original_text = None
        s.text = text
        s.language = tt.script_language(text) or s.language
        db.flush()
        _refresh_full_text(db, tr)
        _clear_verified(tr)  # isi berubah: perlu diperiksa ulang
    db.flush()
    return s


def patch_topic(db: Session, user: User, job_id: uuid.UUID, topic_id: uuid.UUID, body: TopicPatch) -> TranscriptTopic:
    tr = transcript_of(db, user, job_id)
    t = db.get(TranscriptTopic, topic_id)
    if t is None or t.transcript_id != tr.id:
        raise _err(404, "topic_not_found", "Topik tidak ditemukan")
    if body.title is not None and body.title.strip():
        t.title, t.title_edited = body.title.strip(), True
    if body.summary is not None:
        t.summary, t.summary_edited = body.summary.strip(), True
    tr.updated_at = _now()
    db.flush()
    return t


def _rebuild(db: Session, tr: Transcript, changed: set[uuid.UUID]) -> None:
    """Hitung ulang waktu, kata kunci, judul, dan ringkasan (yang belum diedit user) untuk topik berubah."""
    topics = _topics(db, tr)
    tmap = _topic_map(db, tr)
    segs = {s.id: s for s in _segments(db, tr)}
    groups = [[segs[s].text for s in tmap.get(t.id, []) if s in segs] for t in topics]
    described = tt.describe_topics(groups)
    for t, d in zip(topics, described, strict=True):
        ids = [s for s in tmap.get(t.id, []) if s in segs]
        if ids:
            t.start_time, t.end_time = segs[ids[0]].start_time, segs[ids[-1]].end_time
        if t.id in changed:
            t.keywords = d["keywords"]
            if not t.title_edited:
                t.title = d["title"][:200]
            if not t.summary_edited:
                t.summary = d["summary"]
    tr.updated_at = _now()
    db.flush()


def _renumber(db: Session, tr: Transcript) -> None:
    for i, t in enumerate(_topics(db, tr)):
        t.sequence_number = i
    db.flush()


def merge_topics(db: Session, user: User, job_id: uuid.UUID, topic_ids: list[uuid.UUID]) -> None:
    tr = transcript_of(db, user, job_id)
    topics = _topics(db, tr)
    pos = {t.id: i for i, t in enumerate(topics)}
    if any(tid not in pos for tid in topic_ids):
        raise _err(404, "topic_not_found", "Topik tidak ditemukan")
    idx = sorted({pos[t] for t in topic_ids})
    if idx != list(range(idx[0], idx[-1] + 1)):
        raise _err(422, "topics_not_adjacent", "Hanya topik yang berurutan yang bisa digabung")
    keep = topics[idx[0]]
    tmap = _topic_map(db, tr)
    seq = len(tmap.get(keep.id, []))
    for i in idx[1:]:
        t = topics[i]
        for sid in tmap.get(t.id, []):
            db.execute(update(TopicSegment).where(TopicSegment.segment_id == sid)
                       .values(topic_id=keep.id, sequence_number=seq))
            seq += 1
        if t.summary_edited and keep.summary_edited:
            keep.summary = f"{keep.summary}\n{t.summary}".strip()
        db.flush()
        db.delete(t)
    db.flush()
    _renumber(db, tr)
    _rebuild(db, tr, {keep.id})


def split_topic(db: Session, user: User, job_id: uuid.UUID, topic_id: uuid.UUID, segment_id: uuid.UUID) -> None:
    tr = transcript_of(db, user, job_id)
    t = db.get(TranscriptTopic, topic_id)
    if t is None or t.transcript_id != tr.id:
        raise _err(404, "topic_not_found", "Topik tidak ditemukan")
    ids = _topic_map(db, tr).get(t.id, [])
    if segment_id not in ids:
        raise _err(404, "segment_not_found", "Segmen tidak ada di topik ini")
    k = ids.index(segment_id)
    if k == 0:
        raise _err(422, "split_at_start", "Pilih segmen setelah segmen pertama topik")
    # geser topik setelahnya satu nomor (constraint unik deferrable)
    db.execute(update(TranscriptTopic).where(TranscriptTopic.transcript_id == tr.id,
                                             TranscriptTopic.sequence_number > t.sequence_number)
               .values(sequence_number=TranscriptTopic.sequence_number + 1))
    new = TranscriptTopic(transcript_id=tr.id, sequence_number=t.sequence_number + 1, title="Topik", summary="",
                          keywords=[], start_time=t.start_time, end_time=t.end_time)
    db.add(new)
    db.flush()
    for n, sid in enumerate(ids[k:]):
        db.execute(update(TopicSegment).where(TopicSegment.segment_id == sid).values(topic_id=new.id, sequence_number=n))
    db.flush()
    _renumber(db, tr)
    _rebuild(db, tr, {t.id, new.id})


def latest_for_media(db: Session, user: User, media_id: uuid.UUID) -> TranscriptionJob | None:
    own_asset(db, user, media_id)
    return db.scalar(select(TranscriptionJob).where(TranscriptionJob.media_id == media_id,
                                                    TranscriptionJob.user_id == user.id)
                     .order_by(TranscriptionJob.created_at.desc()).limit(1))


def media_of(db: Session, tr: Transcript) -> MediaAsset:
    return db.get(MediaAsset, tr.media_id)
