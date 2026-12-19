"""Pengayaan soal (furigana + AI), AI Assistant builder, dan AI Tutor."""
import logging
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ai.enrichment import (
    ASSIST_PROMPT_VERSION, ASSIST_SYSTEM, ENRICH_PROMPT_VERSION, ENRICH_SYSTEM, TUTOR_PROMPT_VERSION, TUTOR_SYSTEM,
    AssistResult, Enrichment, TutorReply, question_block,
)
from app.ai.providers import (
    AI_NOT_CONFIGURED_MSG, Attachment, LLMProviderError, ai_context, get_provider,
)
from app.ai.providers.base import AUDIO_UNSUPPORTED_MSG
from app.ai.transcription import TRANSCRIBE_PROMPT_VERSION, TRANSCRIBE_SYSTEM, Transcript
from app.core.config import get_settings
from app.models import AuditLog, GrammarPattern, MediaAsset, Question, QuestionExplanation, User
from app.models.enums import AnswerOrigin, ChatRole, ContentOrigin, ExplanationKind, VerificationStatus
from app.models import AIConversation, AIMessage
from app.services import audit, furigana
from app.services.question_service import get_visible

log = logging.getLogger("app.ai")
AI_CALL = "ai.call"
TUTOR_HISTORY = 12  # pesan terakhir yang dikirim ulang ke model


def _err(status: int, code: str, message: str, headers: dict | None = None) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message}, headers=headers)


def ensure_ai(db: Session, user: User) -> None:
    s = get_settings()
    if s.resolved_ai_provider == "none":
        raise _err(503, "ai_not_configured", AI_NOT_CONFIGURED_MSG)
    limit = s.ai_daily_limit_per_user
    if limit > 0:
        since = datetime.now(UTC) - timedelta(days=1)
        used = db.scalar(select(func.count()).select_from(AuditLog).where(
            AuditLog.user_id == user.id, AuditLog.action == AI_CALL, AuditLog.created_at >= since)) or 0
        if used >= limit:
            raise _err(429, "ai_daily_limit", f"Batas {limit} permintaan AI per 24 jam tercapai. Coba lagi besok.")


def _call(db: Session, user: User, *, system: str, content: str, schema, prompt_version: str, purpose: str,
          attachments: list[Attachment] | None = None, upload_large: tuple[str, bytes] | None = None):
    ensure_ai(db, user)
    audio = upload_large is not None or any(a.mime_type.startswith("audio/") for a in attachments or [])
    prov = get_provider("audio" if audio else None)
    try:
        with ai_context(user_id=user.id, purpose=purpose):
            if upload_large is not None:
                mime, data = upload_large
                if prov.name == "openai":
                    attachments = [Attachment(mime, data)]  # OpenAI-compatible: dikirim ke /audio/transcriptions
                elif not hasattr(prov, "upload_file"):
                    raise LLMProviderError(AUDIO_UNSUPPORTED_MSG, code="ai_unsupported")
                else:
                    # File besar (audio) diupload dulu ke provider (Gemini Files API) lalu dirujuk lewat URI
                    attachments = [Attachment(mime, file_uri=prov.upload_file(mime, data))]
            result, usage = prov.generate_structured(system=system, user_content=content, schema=schema,
                                                     prompt_version=prompt_version, attachments=attachments)
    except LLMProviderError as e:
        status = 429 if e.code == "ai_rate_limited" else 503 if e.retryable or e.code == "ai_not_configured" else 502
        headers = {"Retry-After": "30"} if status == 429 else None
        raise _err(status, e.code, e.message, headers) from e
    audit.record(db, AI_CALL, user.id, meta={"purpose": purpose, "model": usage.model,
                                             "in": usage.input_tokens, "out": usage.output_tokens})
    return result, usage


def _answer(q: Question) -> tuple[int | None, str]:
    pos = next((o.position for o in q.options if o.is_correct), None)
    if pos is None:
        return None, "none"
    verified = q.answer_origin in (AnswerOrigin.SOURCE_DOCUMENT, AnswerOrigin.USER_VERIFIED)
    return pos, "verified" if verified else "unverified"


def _upsert(db: Session, user: User, q: Question, kind: ExplanationKind, content: dict, origin: ContentOrigin,
            *, language: str = "id", model: str | None = None, prompt_version: str | None = None,
            protect_human: bool = True) -> bool:
    """Simpan pengayaan. Konten dari sumber/user tidak pernah ditimpa AI."""
    cur = db.scalar(select(QuestionExplanation).where(QuestionExplanation.question_id == q.id,
                                                      QuestionExplanation.kind == kind,
                                                      QuestionExplanation.language == language))
    status = VerificationStatus.NEEDS_REVIEW if origin == ContentOrigin.AI_GENERATED else VerificationStatus.UNVERIFIED
    if cur is not None:
        if protect_human and cur.origin in (ContentOrigin.SOURCE, ContentOrigin.USER):
            return False
        cur.content, cur.origin, cur.verification_status = content, origin, status
        cur.llm_model, cur.prompt_version, cur.created_by = model, prompt_version, user.id
        cur.updated_at = datetime.now(UTC)
    else:
        db.add(QuestionExplanation(question_id=q.id, kind=kind, language=language, content=content, origin=origin,
                                   verification_status=status, llm_model=model, prompt_version=prompt_version,
                                   created_by=user.id))
    return True


# ------------------------------------------------------------------ furigana

def generate_furigana(db: Session, user: User, qid: uuid.UUID) -> Question:
    q = get_visible(db, user, qid)
    content = furigana.for_question(q.prompt_ja, q.stem_ja, q.effective_passage_ja, [o.text_ja for o in q.options])
    _upsert(db, user, q, ExplanationKind.FURIGANA, content, ContentOrigin.ANALYZER, language="ja", protect_human=False)
    db.flush()
    return q


def invalidate_generated(db: Session, q: Question) -> None:
    """Dipanggil saat isi soal berubah: furigana analisis dihapus, penjelasan AI ditandai usang."""
    for e in db.scalars(select(QuestionExplanation).where(QuestionExplanation.question_id == q.id)):
        if e.origin == ContentOrigin.ANALYZER:
            db.delete(e)
        elif e.origin == ContentOrigin.AI_GENERATED:
            e.content = {**e.content, "stale": True}


# ------------------------------------------------------------------ pengayaan AI

def enrich(db: Session, user: User, qid: uuid.UUID) -> dict:
    q = get_visible(db, user, qid)
    pos, status = _answer(q)
    opts = [o.text_ja for o in sorted(q.options, key=lambda o: o.position)]
    image = _image_attachment(db, q)
    image_note = next((e.content.get("text") for e in _expls(db, q) if e.kind == ExplanationKind.IMAGE_DESCRIPTION), None)
    audio = db.get(MediaAsset, q.audio_asset_id) if q.audio_asset_id else None
    content = question_block(prompt=q.prompt_ja, passage=q.effective_passage_ja, stem=q.stem_ja, target=q.target_text,
                             options=opts, answer_position=pos, answer_status=status, category=q.category.value,
                             image_attached=image is not None, image_note=image_note,
                             transcript=audio.transcript_ja if audio else None)
    res, usage = _call(db, user, system=ENRICH_SYSTEM, content=content, schema=Enrichment,
                       prompt_version=ENRICH_PROMPT_VERSION, purpose="enrich", attachments=[image] if image else None)
    ai_pos = res.answer_position if res.answer_position and 1 <= res.answer_position <= len(opts) else None
    if pos is None:
        key_status = "ai_suggested" if ai_pos else "unknown"
    elif ai_pos is None:
        key_status = "ai_unsure"
    else:
        key_status = "agrees" if ai_pos == pos else "conflict"
    kw = {"model": usage.model, "prompt_version": ENRICH_PROMPT_VERSION}
    ai = ContentOrigin.AI_GENERATED
    skipped = []
    if not _upsert(db, user, q, ExplanationKind.TRANSLATION_ID, {"text": res.translation_id}, ai, **kw):
        skipped.append("translation_id")
    if not _upsert(db, user, q, ExplanationKind.CORRECT_ANSWER,
                   {"text": res.correct_explanation_id, "answer_position": ai_pos, "key_status": key_status}, ai, **kw):
        skipped.append("correct_answer")
    notes = sorted((n for n in res.option_notes if 1 <= n.position <= len(opts)), key=lambda n: n.position)
    _upsert(db, user, q, ExplanationKind.DISTRACTORS,
            {"options": [n.model_dump() for n in notes], "answer_position": ai_pos, "key_status": key_status}, ai, **kw)
    _upsert(db, user, q, ExplanationKind.SENTENCE_ANALYSIS,
            {"text": res.sentence_analysis_id,
             "pattern": res.sentence_pattern.model_dump() if res.sentence_pattern else None,
             "reading_guide": res.reading_guide.model_dump() if res.reading_guide else None}, ai, **kw)
    _upsert(db, user, q, ExplanationKind.VOCABULARY, {"items": [v.model_dump() for v in res.vocabulary[:12]]}, ai, **kw)
    _upsert(db, user, q, ExplanationKind.GRAMMAR, {"items": [g.model_dump() for g in res.grammar[:5]]}, ai, **kw)
    _upsert(db, user, q, ExplanationKind.KANJI, {"items": [k.model_dump() for k in res.kanji[:10]]}, ai, **kw)
    if res.image_explanation_id:
        _upsert(db, user, q, ExplanationKind.IMAGE_DESCRIPTION, {"text": res.image_explanation_id}, ai, **kw)
    _upsert(db, user, q, ExplanationKind.EXAM_STRATEGY,
            {"text": res.strategy_id, "confidence": res.confidence, "key_points": res.key_points[:6]}, ai, **kw)
    linked = _link_grammar(db, user, q, [g.pattern for g in res.grammar])
    # Furigana sekalian dibuat (lokal, tanpa AI) bila belum ada
    if not any(e.kind == ExplanationKind.FURIGANA and e.language == "ja" for e in _expls(db, q)):
        generate_furigana(db, user, q.id)
    db.flush()
    return {"key_status": key_status, "skipped_human_content": skipped, "linked_grammar": linked}


def _image_attachment(db: Session, q: Question) -> Attachment | None:
    """Gambar soal ikut dikirim ke AI agar ilustrasi/pilihan bergambar ikut dijelaskan."""
    if not q.image_asset_id:
        return None
    from app.services.storage import StorageError, get_storage
    a = db.get(MediaAsset, q.image_asset_id)
    if a is None or a.size_bytes > 10 * 1024 * 1024:
        return None
    try:
        return Attachment(a.mime_type, get_storage(a.storage_backend).get(a.storage_key))
    except StorageError:
        return None


MAX_TRANSCRIBE_MB = 60
INLINE_AUDIO_MB = 14  # batas request inline Gemini 20 MB termasuk base64


def transcribe(db: Session, user: User, asset_id: uuid.UUID, overwrite: bool = False) -> MediaAsset:
    from app.models.enums import MediaKind
    from app.services.media_service import own_asset
    from app.services.storage import StorageError, get_storage
    from app.services import ai_keys
    cfg = get_settings()
    if cfg.resolved_ai_provider != "mock" and (ai_keys.transcribe_provider() != "gemini" or not cfg.ai_key("gemini")):
        raise _err(409, "use_whisper", "Transkripsi audio memakai Whisper lokal (tanpa kunci AI). Gunakan panel "
                                       "Transkripsi Whisper. Gemini hanya dipakai bila admin memilihnya di Setting.")
    a = own_asset(db, user, asset_id, MediaKind.AUDIO)
    if a.transcript_ja and a.transcript_origin not in ("ai_generated",) and not overwrite:
        raise _err(409, "transcript_exists", "Audio ini sudah punya skrip yang kamu tulis. Pilih timpa untuk membuat transkrip AI.")
    if a.size_bytes > MAX_TRANSCRIBE_MB * 1024 * 1024 or (a.duration_seconds or 0) > 40 * 60:
        raise _err(413, "audio_too_long", f"Audio terlalu panjang untuk ditranskripsi sekaligus (maks {MAX_TRANSCRIBE_MB} MB "
                                          "atau 40 menit). Potong per soal atau per mondai.")
    try:
        data = get_storage(a.storage_backend).get(a.storage_key)
    except StorageError as e:
        raise _err(410, "file_missing", "File audio tidak ditemukan di storage") from e
    dur = f" Durasi sekitar {round(a.duration_seconds)} detik." if a.duration_seconds else ""
    content = f"Transkripsikan audio choukai terlampir ({a.title}).{dur}"
    large = len(data) > INLINE_AUDIO_MB * 1024 * 1024
    res, usage = _call(db, user, system=TRANSCRIBE_SYSTEM, content=content, schema=Transcript,
                       prompt_version=TRANSCRIBE_PROMPT_VERSION, purpose="transcribe",
                       attachments=None if large else [Attachment(a.mime_type, data)],
                       upload_large=(a.mime_type, data) if large else None)
    segs = sorted((s for s in res.segments if s.text_ja), key=lambda s: s.start)
    a.transcript_segments = [s.model_dump() for s in segs]
    a.transcript_vocab = [v.model_dump() for v in res.vocabulary[:30]]
    a.transcript_ja = "\n".join(f"{s.speaker}：{s.text_ja}" if s.speaker else s.text_ja for s in segs)[:20000]
    a.transcript_origin, a.transcript_model = "ai_generated", usage.model
    a.note = a.note or (f"Ringkasan AI: {res.summary_id}"[:255] if res.summary_id else None)
    db.flush()
    return a


def _expls(db: Session, q: Question) -> list[QuestionExplanation]:
    return list(db.scalars(select(QuestionExplanation).where(QuestionExplanation.question_id == q.id)))


def _norm_pattern(p: str) -> str:
    return p.replace("〜", "").replace("～", "").replace("~", "").replace(" ", "").strip()


def _link_grammar(db: Session, user: User, q: Question, patterns: list[str]) -> list[str]:
    """Hubungkan soal milik user ke pola di Grammar Library bila namanya cocok persis (tanpa 〜)."""
    if q.owner_id != user.id or not patterns:
        return []
    wanted = {_norm_pattern(p) for p in patterns if p}
    linked = []
    from app.services.grammar_service import visible as grammar_visible
    for g in db.scalars(select(GrammarPattern).where(grammar_visible(user))):
        if _norm_pattern(g.pattern) in wanted and g not in q.grammar_patterns:
            q.grammar_patterns.append(g)
            linked.append(g.pattern)
    return linked


# ------------------------------------------------------------------ AI Assistant (builder)

def assist(db: Session, user: User, *, prompt: str | None, passage: str | None, stem: str, target: str | None,
           options: list[str], correct_position: int | None) -> dict:
    content = question_block(prompt=prompt, passage=passage, stem=stem, target=target, options=options,
                             answer_position=correct_position,
                             answer_status="unverified" if correct_position else "none").replace(
        "<question>", "<draft>").replace("</question>", "</draft>")
    res, usage = _call(db, user, system=ASSIST_SYSTEM, content=content, schema=AssistResult,
                       prompt_version=ASSIST_PROMPT_VERSION, purpose="assist")
    sug = res.suggested_position if res.suggested_position and 1 <= res.suggested_position <= len(options) else None
    toks = furigana.tokens(stem)
    from app.services.grammar_service import visible as grammar_visible
    known = {_norm_pattern(g.pattern): g for g in db.scalars(select(GrammarPattern).where(grammar_visible(user)))}
    grammar_ids = [str(known[_norm_pattern(p)].id) for p in res.grammar_patterns if _norm_pattern(p) in known]
    return {
        **res.model_dump(), "suggested_position": sug,
        "reading": furigana.reading_text(toks) if toks else None,
        "grammar_ids": grammar_ids, "model": usage.model,
        "answer_conflict": bool(correct_position and sug and sug != correct_position),
    }


# ------------------------------------------------------------------ AI Tutor

def _conv(db: Session, user: User, cid: uuid.UUID) -> AIConversation:
    c = db.get(AIConversation, cid)
    if c is None or c.user_id != user.id:
        raise _err(404, "not_found", "Percakapan tidak ditemukan")
    return c


def list_conversations(db: Session, user: User) -> list[AIConversation]:
    return list(db.scalars(select(AIConversation).where(AIConversation.user_id == user.id)
                           .order_by(AIConversation.updated_at.desc()).limit(50)))


def messages_of(db: Session, c: AIConversation) -> list[AIMessage]:
    return list(db.scalars(select(AIMessage).where(AIMessage.conversation_id == c.id).order_by(AIMessage.created_at, AIMessage.id)))


def get_conversation(db: Session, user: User, cid: uuid.UUID) -> tuple[AIConversation, list[AIMessage]]:
    c = _conv(db, user, cid)
    return c, messages_of(db, c)


def delete_conversation(db: Session, user: User, cid: uuid.UUID) -> None:
    db.delete(_conv(db, user, cid))


def tutor_message(db: Session, user: User, *, text: str, conversation_id: uuid.UUID | None,
                  question_id: uuid.UUID | None) -> tuple[AIConversation, list[AIMessage]]:
    ensure_ai(db, user)
    if conversation_id:
        c = _conv(db, user, conversation_id)
    else:
        if question_id:
            get_visible(db, user, question_id)
        prov = get_provider()
        c = AIConversation(user_id=user.id, question_id=question_id, title=text.strip()[:120],
                           provider=prov.name, model=prov.model)
        db.add(c)
        db.flush()
    history = messages_of(db, c)[-TUTOR_HISTORY:]
    parts = []
    if c.question_id:
        q = db.get(Question, c.question_id)
        if q is not None and q.deleted_at is None:
            pos, status = _answer(q)
            parts.append(question_block(prompt=q.prompt_ja, passage=q.effective_passage_ja, stem=q.stem_ja, target=q.target_text,
                                        options=[o.text_ja for o in sorted(q.options, key=lambda o: o.position)],
                                        answer_position=pos, answer_status=status))
    for m in history:
        tag = "student" if m.role == ChatRole.USER else "tutor"
        parts.append(f"<{tag}>{m.content}</{tag}>")
    parts.append(f"<student>{text}</student>")
    parts.append("Balas pesan terakhir siswa.")
    res, usage = _call(db, user, system=TUTOR_SYSTEM, content="\n".join(parts), schema=TutorReply,
                       prompt_version=TUTOR_PROMPT_VERSION, purpose="tutor")
    now = datetime.now(UTC)  # waktu eksplisit: now() Postgres sama untuk satu transaksi
    db.add(AIMessage(conversation_id=c.id, role=ChatRole.USER, content=text, created_at=now))
    db.add(AIMessage(conversation_id=c.id, role=ChatRole.ASSISTANT, content=res.reply, created_at=now + timedelta(milliseconds=1),
                     input_tokens=usage.input_tokens, output_tokens=usage.output_tokens))
    c.updated_at = datetime.now(UTC)
    db.flush()
    return c, messages_of(db, c)
