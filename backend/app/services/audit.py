import uuid

from sqlalchemy.orm import Session

from app.models import AuditLog


def record(db: Session, action: str, user_id: uuid.UUID | None = None, entity_type: str | None = None,
           entity_id: str | None = None, meta: dict | None = None, ip: str | None = None) -> None:
    db.add(AuditLog(user_id=user_id, action=action, entity_type=entity_type, entity_id=entity_id,
                    meta=meta, ip_address=ip))
