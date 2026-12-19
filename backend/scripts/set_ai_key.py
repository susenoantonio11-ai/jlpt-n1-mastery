"""Isi API key AI dari server (operator) tanpa membuka file env. Key diketik tanpa tampil (getpass), lalu
disimpan TERENKRIPSI di Postgres (tabel app_secrets). Key tidak pernah dicetak.

    docker exec -it manabi-backend-prod python -m scripts.set_ai_key gemini       # minta key, uji, simpan
    docker exec -it manabi-backend-prod python -m scripts.set_ai_key anthropic --no-verify
    docker exec -it manabi-backend-prod python -m scripts.set_ai_key openai
    docker exec -it manabi-backend-prod python -m scripts.set_ai_key openai --prefer   # simpan key + jadikan provider aktif
    docker exec -it manabi-backend-prod python -m scripts.set_ai_key --status     # provider aktif + 4 karakter terakhir
    docker exec -it manabi-backend-prod python -m scripts.set_ai_key gemini --delete

Key juga bisa dikirim lewat stdin (mis. dari password manager) tanpa masuk riwayat shell:
    pbpaste | ssh vps 'docker exec -i manabi-backend-prod python -m scripts.set_ai_key gemini --stdin'
"""
import argparse
import getpass
import sys

from app.core import secret_box
from app.core.config import get_settings
from app.db.session import SessionLocal
from app.services import ai_keys


def _status() -> None:
    with SessionLocal() as db:
        for k in ai_keys.status(db):
            src = k.source or "-"
            tail = f"...{k.last4}" if k.last4 else "-"
            bad = "  (GAGAL DEKRIPSI: isi ulang)" if not k.decrypt_ok else ""
            print(f"{k.provider:<10} configured={str(k.configured).lower():<5} source={src:<12} key={tail}{bad}")
    ai_keys.invalidate()
    print(f"provider aktif: {get_settings().resolved_ai_provider}  enkripsi: {secret_box.key_mode()}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("provider", nargs="?", choices=ai_keys.PROVIDERS)
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--delete", action="store_true")
    ap.add_argument("--stdin", action="store_true", help="baca key dari stdin, bukan prompt")
    ap.add_argument("--no-verify", action="store_true", help="lewati uji key ke provider")
    ap.add_argument("--prefer", action="store_true", help="jadikan provider ini pilihan utama mode auto")
    args = ap.parse_args()
    if args.status or not args.provider:
        _status()
        return 0
    if args.delete:
        with SessionLocal() as db:
            done = ai_keys.delete(db, args.provider, None)
            db.commit()
        print("Key dihapus dari database." if done else "Tidak ada key di database untuk provider ini.")
        _status()
        return 0
    value = sys.stdin.readline() if args.stdin else getpass.getpass(f"API key {args.provider} (tidak tampil): ")
    try:
        value = ai_keys.validate_format(value)
    except ValueError as e:
        print(f"Ditolak: {e}")
        return 2
    if not args.no_verify:
        ok, msg = ai_keys.verify(args.provider, value)
        print(msg)
        if not ok:
            return 3
    with SessionLocal() as db:
        ai_keys.save(db, args.provider, value, None)
        if args.prefer:
            ai_keys.set_preferred(db, args.provider, None)
        db.commit()
    print(f"Tersimpan terenkripsi (...{value[-4:]}).")
    _status()
    return 0


if __name__ == "__main__":
    sys.exit(main())
