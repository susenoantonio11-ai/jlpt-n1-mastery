from fastapi import APIRouter

from app.api.v1.endpoints import ai, analytics, auth, collect, dashboard, grammar, health, imports, kanji_library, library, media, planner, practice, questions, study_cards, transcriptions, users, vocab

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(dashboard.router)
api_router.include_router(questions.router)
api_router.include_router(questions.notes_router)
api_router.include_router(imports.router)
api_router.include_router(ai.router)
api_router.include_router(grammar.router)
api_router.include_router(practice.router)
api_router.include_router(analytics.router)
api_router.include_router(planner.router)
api_router.include_router(study_cards.router)
api_router.include_router(transcriptions.router)
api_router.include_router(media.router)
api_router.include_router(library.router)
api_router.include_router(collect.router)
api_router.include_router(vocab.router)
api_router.include_router(kanji_library.router)
