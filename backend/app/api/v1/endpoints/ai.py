import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Response, status
from sqlalchemy import func, select

from app.api.deps import CurrentUser, DbSession
from app.ai.providers import get_provider
from app.core.config import get_settings
from app.models import AuditLog
from app.schemas.ai import (
    AIStatus, AssistIn, AssistOut, ConversationDetail, ConversationOut, EnrichOut, MessageOut, TutorIn,
)
from app.services import ai_service as svc
from app.services import question_service as qsvc
from app.services.import_service import AI_NOTICE

router = APIRouter(tags=["ai"])


@router.get("/ai/status", response_model=AIStatus)
def ai_status(user: CurrentUser, db: DbSession):
    s = get_settings()
    prov = s.resolved_ai_provider
    used = db.scalar(select(func.count()).select_from(AuditLog).where(
        AuditLog.user_id == user.id, AuditLog.action == svc.AI_CALL,
        AuditLog.created_at >= datetime.now(UTC) - timedelta(days=1))) or 0
    return AIStatus(configured=prov != "none", provider=prov, model=None if prov == "none" else get_provider().model,
                    daily_limit=s.ai_daily_limit_per_user, used_last_24h=used, data_notice=AI_NOTICE.get(prov))


@router.post("/questions/{qid}/furigana", response_model=EnrichOut)
def furigana(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.generate_furigana(db, user, qid)
    db.commit()
    return EnrichOut(question=qsvc.question_detail(db, user, qsvc.get_visible(db, user, qid)))


@router.post("/questions/{qid}/enrich", response_model=EnrichOut)
def enrich(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    info = svc.enrich(db, user, qid)
    db.commit()
    db.expire_all()
    return EnrichOut(question=qsvc.question_detail(db, user, qsvc.get_visible(db, user, qid)), **info)


@router.post("/ai/assist", response_model=AssistOut)
def assist(body: AssistIn, user: CurrentUser, db: DbSession):
    out = svc.assist(db, user, prompt=body.prompt_ja, passage=body.passage_ja, stem=body.stem_ja,
                     target=body.target_text, options=body.options, correct_position=body.correct_position)
    db.commit()
    return out


@router.get("/ai/tutor/conversations", response_model=list[ConversationOut])
def conversations(user: CurrentUser, db: DbSession):
    return svc.list_conversations(db, user)


def _detail(c, msgs) -> ConversationDetail:
    return ConversationDetail(**ConversationOut.model_validate(c).model_dump(),
                              messages=[MessageOut.model_validate(m) for m in msgs])


@router.get("/ai/tutor/conversations/{cid}", response_model=ConversationDetail)
def conversation(cid: uuid.UUID, user: CurrentUser, db: DbSession):
    return _detail(*svc.get_conversation(db, user, cid))


@router.delete("/ai/tutor/conversations/{cid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(cid: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_conversation(db, user, cid)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/ai/tutor/messages", response_model=ConversationDetail)
def tutor_message(body: TutorIn, user: CurrentUser, db: DbSession):
    c, msgs = svc.tutor_message(db, user, text=body.content, conversation_id=body.conversation_id,
                                question_id=body.question_id)
    db.commit()
    return _detail(c, msgs)
