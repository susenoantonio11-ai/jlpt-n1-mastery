"""Atur role akun MANABI dari server (operator), bukan dari browser. Tidak ada endpoint self-promotion.

    python -m scripts.set_role --list                 # daftar admin saat ini (email disamarkan)
    python -m scripts.set_role EMAIL admin            # jadikan admin (Content Studio)
    python -m scripts.set_role EMAIL learner          # kembalikan ke learner

Menolak mencabut admin terakhir agar Content Studio tidak terkunci. Setiap perubahan dicatat di audit_logs.
"""
import argparse
import sys

from sqlalchemy import func, select

from app.db.session import SessionLocal
from app.models import User
from app.models.enums import UserRole
from app.services import audit


def _mask(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:2]}***@{domain}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("email", nargs="?")
    ap.add_argument("role", nargs="?", choices=[r.value for r in UserRole])
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()
    with SessionLocal() as db:
        if args.list or not args.email:
            admins = list(db.scalars(select(User).where(User.role == UserRole.ADMIN).order_by(User.created_at)))
            print(f"{len(admins)} admin:")
            for u in admins:
                print(f"  {_mask(u.email)}  ({u.display_name})")
            return 0
        if not args.role:
            print("Sebutkan role: admin atau learner")
            return 2
        u = db.scalar(select(User).where(func.lower(User.email) == args.email.strip().lower()))
        if u is None:
            print("Akun tidak ditemukan")
            return 1
        new = UserRole(args.role)
        if u.role == new:
            print(f"Tidak berubah: {_mask(u.email)} sudah {new.value}")
            return 0
        if u.role == UserRole.ADMIN and new != UserRole.ADMIN:
            n = db.scalar(select(func.count()).select_from(User).where(User.role == UserRole.ADMIN)) or 0
            if n <= 1:
                print("Ditolak: ini admin terakhir")
                return 1
        old = u.role
        u.role = new
        audit.record(db, "user.role_changed", None, "user", str(u.id), meta={"from": old.value, "to": new.value,
                                                                            "by": "operator_cli"})
        db.commit()
        print(f"OK: {_mask(u.email)} {old.value} -> {new.value}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
