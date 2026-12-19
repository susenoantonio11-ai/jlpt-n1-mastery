"""Endpoint AI Transcription & Topic Segmentation (Media Library).

Mengikuti konvensi MANABI: prefix /api/v1, auth cookie JWT yang sama (CurrentUser), error {code, message}.
Spesifikasi /api/media/transcriptions/... dipetakan ke /api/v1/media/transcriptions/...
"""
import re
import unicodedata
import uuid
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Query, Response, status

from app.api.deps import AdminUser, CurrentUser, DbSession
from app.schemas.transcription import (
    SegmentOut, SegmentPatch, TopicMerge, TopicOut, TopicPatch, TopicsOut, TopicSplit, TranscriptionCreate,
    TranscriptionJobOut, TranscriptionOptions, TranscriptOut, TranscriptVerifyIn,
)
from app.services import transcript_export as ex
from app.services import transcription_dispatch as dsp
from app.services import transcription_service as svc
from app.services.media_service import VIDEO_MAX_MB

router = APIRouter(prefix="/media/transcriptions", tags=["transcriptions"])

LANG_LABEL = {"id": "Bahasa Indonesia", "ja": "Bahasa Jepang", "mixed": "Campuran Indonesia-Jepang",
              "other": "Bahasa lain"}


@router.get("/options", response_model=TranscriptionOptions)
def options(user: CurrentUser, db: DbSession):
    from app.core.config import get_settings
    from app.services import ai_keys
    gemini = ai_keys.transcribe_provider() == "gemini" and bool(get_settings().ai_key("gemini"))
    return TranscriptionOptions(languages=["auto", "id", "ja"], models=["small", "medium"], default_model="small",
                                worker_last_seen=svc.worker_last_seen(db), max_video_mb=VIDEO_MAX_MB,
                                llm_transcribe=gemini)


@router.post("", response_model=TranscriptionJobOut, status_code=status.HTTP_202_ACCEPTED)
def create(body: TranscriptionCreate, user: AdminUser, db: DbSession, response: Response):
    """Antrekan transkripsi. Bila media sudah punya job aktif, job itu dikembalikan (200)."""
    job, created = svc.create_job(db, user, body)
    db.commit()
    if not created:
        response.status_code = status.HTTP_200_OK
    dsp.ensure_progress(db, job)  # kirim ke worker VPS (no-op tanpa AI_WORKER_URL)
    return svc.job_out(db, job)


@router.get("", response_model=list[TranscriptionJobOut])
def list_for_media(media_id: uuid.UUID, user: CurrentUser, db: DbSession):
    jobs = svc.list_jobs(db, user, media_id)
    for j in jobs[:1]:  # hanya job terbaru yang mungkin masih aktif
        dsp.ensure_progress(db, j)
    return [svc.job_out(db, j) for j in jobs]


@router.get("/{job_id}", response_model=TranscriptionJobOut)
def get_job(job_id: uuid.UUID, user: CurrentUser, db: DbSession):
    j = svc.own_job(db, user, job_id)
    dsp.ensure_progress(db, j)  # pulihkan job macet dan kirim ulang job yang belum diterima worker
    return svc.job_out(db, j)


@router.get("/{job_id}/result", response_model=TranscriptOut)
def result(job_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.result_out(db, svc.transcript_of(db, user, job_id))


@router.get("/{job_id}/topics", response_model=TopicsOut)
def topics(job_id: uuid.UUID, user: CurrentUser, db: DbSession):
    tr = svc.transcript_of(db, user, job_id)
    return TopicsOut(transcript_id=tr.id, topics=svc.topics_out(db, tr))


@router.patch("/{job_id}/topics/{topic_id}", response_model=TopicOut)
def patch_topic(job_id: uuid.UUID, topic_id: uuid.UUID, body: TopicPatch, user: AdminUser, db: DbSession):
    svc.patch_topic(db, user, job_id, topic_id, body)
    db.commit()
    tr = svc.transcript_of(db, user, job_id)
    return next(t for t in svc.topics_out(db, tr) if t.id == topic_id)


@router.post("/{job_id}/topics/merge", response_model=TopicsOut)
def merge(job_id: uuid.UUID, body: TopicMerge, user: AdminUser, db: DbSession):
    svc.merge_topics(db, user, job_id, body.topic_ids)
    db.commit()
    tr = svc.transcript_of(db, user, job_id)
    return TopicsOut(transcript_id=tr.id, topics=svc.topics_out(db, tr))


@router.post("/{job_id}/topics/{topic_id}/split", response_model=TopicsOut)
def split(job_id: uuid.UUID, topic_id: uuid.UUID, body: TopicSplit, user: AdminUser, db: DbSession):
    svc.split_topic(db, user, job_id, topic_id, body.segment_id)
    db.commit()
    tr = svc.transcript_of(db, user, job_id)
    return TopicsOut(transcript_id=tr.id, topics=svc.topics_out(db, tr))


@router.patch("/{job_id}/segments/{segment_id}", response_model=SegmentOut)
def patch_segment(job_id: uuid.UUID, segment_id: uuid.UUID, body: SegmentPatch, user: AdminUser, db: DbSession):
    s = svc.patch_segment(db, user, job_id, segment_id, body.text)
    db.commit()
    return SegmentOut.model_validate(s)


@router.post("/{job_id}/verify", response_model=TranscriptOut)
def verify(job_id: uuid.UUID, body: TranscriptVerifyIn, user: AdminUser, db: DbSession):
    """Tandai transkrip sudah diperiksa manusia (atau batalkan). Mengedit segmen membatalkan tanda ini."""
    tr, copied = svc.set_verified(db, user, job_id, body.verified)
    db.commit()
    out = svc.result_out(db, tr)
    out.copied_to_media = copied
    return out


@router.post("/{job_id}/retry", response_model=TranscriptionJobOut)
def retry(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    j = svc.retry_job(db, user, job_id)
    db.commit()
    dsp.dispatch(db, j)
    return svc.job_out(db, j)


@router.post("/{job_id}/cancel", response_model=TranscriptionJobOut)
def cancel(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    j = svc.cancel_job(db, user, job_id)
    db.commit()
    return svc.job_out(db, j)


def _ascii_name(title: str) -> str:
    base = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")[:60] or "transkrip"


@router.get("/{job_id}/export")
def export(job_id: uuid.UUID, user: CurrentUser, db: DbSession,
           format: Literal["txt", "srt", "vtt", "docx"] = "txt",
           include_topics: bool = Query(default=True)):
    tr = svc.transcript_of(db, user, job_id)
    job = svc.own_job(db, user, job_id)
    media = svc.media_of(db, tr)
    result = svc.result_out(db, tr)
    segs = [ex.ExportSegment(s.start_time, s.end_time, s.text) for s in result.segments]
    by_id = {s.id: ex.ExportSegment(s.start_time, s.end_time, s.text) for s in result.segments}
    topics = None
    if include_topics:
        tl = svc.topics_out(db, tr)
        topics = [ex.ExportTopic(t.title, t.summary, t.keywords, t.start_time, t.end_time,
                                 [by_id[i] for i in t.segment_ids if i in by_id]) for t in tl] or None
    meta = [f"File: {media.filename}", f"Bahasa: {LANG_LABEL.get(tr.language, tr.language)}",
            f"Model: Whisper {job.model_name} (faster-whisper)",
            f"Dibuat: {tr.created_at:%Y-%m-%d %H:%M} UTC"]
    if topics:
        meta.append("Judul dan ringkasan topik diambil dari kalimat transkrip (ekstraktif), bukan dikarang AI.")
    name = _ascii_name(media.title)
    if format == "srt":
        body, mime = ex.to_srt(segs).encode("utf-8"), "application/x-subrip; charset=utf-8"
    elif format == "vtt":
        body, mime = ex.to_vtt(segs).encode("utf-8"), "text/vtt; charset=utf-8"
    elif format == "docx":
        body = ex.to_docx(media.title, meta, segs, topics)
        mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    else:
        body, mime = ex.to_txt(media.title, meta, segs, topics).encode("utf-8"), "text/plain; charset=utf-8"
    fname = f"{name}.{format}"
    disp = f"attachment; filename=\"{fname}\"; filename*=UTF-8''{quote(media.title[:80] + '.' + format)}"
    return Response(content=body, media_type=mime, headers={"Content-Disposition": disp, "Cache-Control": "private, no-store"})
