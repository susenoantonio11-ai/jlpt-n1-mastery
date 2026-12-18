import uuid

from fastapi import APIRouter, Query, Response, status

from app.api.deps import AdminUser, CurrentUser, DbSession
from app.models.enums import CollectionStatus
from app.schemas.grammar import (
    AssistIn, AssistOut, CandidateOut, CandidatePatchIn, GrammarApproveIn, GrammarApproveOut, GrammarCreateIn,
    GrammarDetail, GrammarFacets, GrammarItem, GrammarJobOut, GrammarPatchIn, GrammarRejectIn, GrammarStartIn, StateIn,
    StateOut,
)
from app.services import grammar_import_service as gimp
from app.services import grammar_service as svc

router = APIRouter(prefix="/grammar", tags=["grammar"])


@router.get("", response_model=list[GrammarItem])
def list_grammar(user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=64),
                 level: int | None = Query(default=None, ge=1, le=5), category: str | None = Query(default=None, max_length=48),
                 status_: CollectionStatus | None = Query(default=None, alias="status"), favorite: bool | None = None,
                 recent: bool = False, source_document_id: uuid.UUID | None = None,
                 difficulty: int | None = Query(default=None, ge=1, le=5), needs_review: bool | None = None,
                 owned: bool | None = None, sort: str = Query(default="level", pattern="^(level|recent|studied|pattern)$")):
    return svc.list_grammar(db, user, level=level, q=q, category=category, status=status_, favorite=favorite, recent=recent,
                            source_document_id=source_document_id, difficulty=difficulty, needs_review=needs_review,
                            owned=owned, sort=sort)


@router.get("/facets", response_model=GrammarFacets)
def facets(user: CurrentUser, db: DbSession):
    return svc.facets(db, user)


@router.post("", response_model=GrammarDetail, status_code=status.HTTP_201_CREATED)
def create_grammar(body: GrammarCreateIn, user: CurrentUser, db: DbSession):
    g = svc.create(db, user, body)
    db.commit()
    return svc.detail(db, user, g.id)


@router.post("/assist", response_model=AssistOut)
def assist(body: AssistIn, user: CurrentUser, db: DbSession):
    out = svc.assist(db, user, body)
    db.commit()  # catatan audit pemakaian AI
    return out


# ------------------------------------------------------------------ import dokumen grammar

@router.get("/imports/jobs", response_model=list[GrammarJobOut])
def import_history(user: CurrentUser, db: DbSession):
    return gimp.history(db, user)


@router.post("/imports/jobs", response_model=GrammarJobOut, status_code=status.HTTP_201_CREATED)
def start_import(body: GrammarStartIn, user: AdminUser, db: DbSession):
    job, reused = gimp.start(db, user, body.document_id, ai_consent=body.ai_consent, vision=body.vision, force=body.force)
    db.commit()
    from app.services import ocr_dispatch
    ocr_dispatch.ensure(db, job)
    return gimp.get_job(db, user, job.id, reused=reused)


@router.get("/imports/jobs/{job_id}", response_model=GrammarJobOut)
def get_import(job_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return gimp.get_job(db, user, job_id)


@router.post("/imports/jobs/{job_id}/step", response_model=GrammarJobOut)
def step_import(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    gimp.step(db, user, job_id)
    from app.models import ExtractionJob
    from app.services import ocr_dispatch
    j = db.get(ExtractionJob, job_id)
    if j is not None:
        ocr_dispatch.ensure(db, j)
    return gimp.get_job(db, user, job_id)


@router.post("/imports/jobs/{job_id}/cancel", response_model=GrammarJobOut)
def cancel_import(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    gimp.cancel(db, user, job_id)
    db.commit()
    return gimp.get_job(db, user, job_id)


@router.get("/imports/jobs/{job_id}/candidates", response_model=list[CandidateOut])
def import_candidates(job_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return gimp.candidates(db, user, job_id)


@router.patch("/imports/candidates/{cid}", response_model=CandidateOut)
def patch_candidate(cid: uuid.UUID, body: CandidatePatchIn, user: AdminUser, db: DbSession):
    out = gimp.patch_candidate(db, user, cid, body)
    db.commit()
    return out


@router.post("/imports/approve", response_model=GrammarApproveOut)
def approve_candidates(body: GrammarApproveIn, user: AdminUser, db: DbSession):
    out = gimp.approve(db, user, body.items)
    db.commit()
    return out


@router.post("/imports/reject")
def reject_candidates(body: GrammarRejectIn, user: AdminUser, db: DbSession):
    n = gimp.reject(db, user, body.ids)
    db.commit()
    return {"rejected": n}


# ------------------------------------------------------------------ satu pola

@router.get("/{gid}", response_model=GrammarDetail)
def grammar_detail(gid: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.detail(db, user, gid)


@router.patch("/{gid}", response_model=GrammarDetail)
def update_grammar(gid: uuid.UUID, body: GrammarPatchIn, user: CurrentUser, db: DbSession):
    svc.update(db, user, gid, body)
    db.commit()
    return svc.detail(db, user, gid)


@router.delete("/{gid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_grammar(gid: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete(db, user, gid)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/{gid}/state", response_model=StateOut)
def set_state(gid: uuid.UUID, body: StateIn, user: CurrentUser, db: DbSession):
    out = svc.set_state(db, user, gid, body)
    db.commit()
    return out
