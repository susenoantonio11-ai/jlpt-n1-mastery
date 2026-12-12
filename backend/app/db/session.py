from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

_s = get_settings()
_connect_args: dict = {"connect_timeout": 10}
if "-pooler" in _s.database_url:
    # PgBouncer (Neon pooler) mode transaksi: matikan prepared statement otomatis psycopg
    _connect_args["prepare_threshold"] = None
engine = create_engine(_s.database_url, pool_pre_ping=True, pool_size=_s.db_pool_size,
                       max_overflow=_s.db_max_overflow, pool_recycle=_s.db_pool_recycle_seconds,
                       connect_args=_connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
