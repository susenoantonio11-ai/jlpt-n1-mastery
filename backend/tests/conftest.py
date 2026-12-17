import os

os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://jlpt:jlpt_dev_password@localhost:5432/jlpt_n1_test")
os.environ["ENVIRONMENT"] = "test"

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core.rate_limit import limiter  # noqa: E402
from app.db.session import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _migrate():
    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "alembic"))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def _clean_db():
    limiter.enabled = False
    yield
    with engine.begin() as conn:
        tables = conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('alembic_version', 'jlpt_levels')")).scalars().all()
        conn.execute(text("TRUNCATE " + ", ".join(f'"{t}"' for t in tables) + " RESTART IDENTITY CASCADE"))


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture
def db():
    with SessionLocal() as s:
        yield s


def register(client, email="user@example.com", password="Password123", name="Tester"):
    return client.post("/api/v1/auth/register", json={"email": email, "password": password, "display_name": name})


def promote(email: str, role: str = "admin") -> None:
    """Jadikan akun admin langsung di database (setara scripts/set_role.py). API tidak punya self-promotion."""
    with engine.begin() as conn:
        conn.execute(text("UPDATE users SET role = :r WHERE lower(email) = lower(:e)"), {"r": role, "e": email})


def register_admin(client, email="user@example.com", password="Password123", name="Tester"):
    """Akun pengelola konten (Content Studio): import, upload, proses, review, publish butuh role admin."""
    r = register(client, email=email, password=password, name=name)
    promote(email)
    return r
