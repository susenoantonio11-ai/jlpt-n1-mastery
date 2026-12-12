from fastapi import APIRouter

from app.api.v1.endpoints import ai, analytics, auth, dashboard, grammar, health, imports, planner, practice, questions, users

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
