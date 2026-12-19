"""Enkripsi rahasia aplikasi (API key AI) yang disimpan di Postgres.

Isi kolom hanya ciphertext Fernet (AES-128-CBC + HMAC-SHA256). Master key TIDAK pernah ada di repo atau database:
- SECRETS_ENCRYPTION_KEY (disarankan): key Fernet khusus di file env server (izin 600), dibuat sekali dengan
  `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` di server.
- Bila kosong, key diturunkan dari JWT_SECRET_KEY lewat HKDF-SHA256 dengan label khusus, sehingga fitur tetap
  aman tanpa langkah tambahan. Setelah SECRETS_ENCRYPTION_KEY dipasang, ciphertext lama tetap bisa dibaca
  (MultiFernet mencoba semua key) dan otomatis dienkripsi ulang dengan key khusus saat disimpan berikutnya.
"""
import base64
import hashlib
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import get_settings

_HKDF_INFO = b"manabi/app-secrets/v1"


class SecretDecryptError(RuntimeError):
    pass


def _derived_key() -> bytes:
    jwt = get_settings().jwt_secret_key.get_secret_value().encode()
    raw = HKDF(algorithm=hashes.SHA256(), length=32, salt=b"manabi-app-secrets", info=_HKDF_INFO).derive(jwt)
    return base64.urlsafe_b64encode(raw)


@lru_cache
def _keys() -> tuple[bytes, ...]:
    s = get_settings()
    keys: list[bytes] = []
    dedicated = s.secrets_encryption_key.get_secret_value().strip() if s.secrets_encryption_key else ""
    if dedicated:
        Fernet(dedicated.encode())  # validasi format, gagal = konfigurasi salah (start ditolak di validator)
        keys.append(dedicated.encode())
    keys.append(_derived_key())
    return tuple(keys)


def key_mode() -> str:
    """dedicated = SECRETS_ENCRYPTION_KEY dipakai, derived = turunan JWT_SECRET_KEY."""
    return "dedicated" if len(_keys()) > 1 else "derived"


def key_id() -> str:
    """Sidik jari pendek master key aktif (bukan key-nya), untuk tahu ciphertext dibuat dengan key mana."""
    return hashlib.sha256(_keys()[0]).hexdigest()[:12]


def encrypt(plain: str) -> str:
    return Fernet(_keys()[0]).encrypt(plain.encode()).decode()


def decrypt(token: str) -> str:
    try:
        return MultiFernet([Fernet(k) for k in _keys()]).decrypt(token.encode()).decode()
    except InvalidToken as e:
        raise SecretDecryptError("Ciphertext tidak bisa didekripsi dengan master key saat ini.") from e


def reset_cache() -> None:
    _keys.cache_clear()
