from slowapi import Limiter
from slowapi.util import get_remote_address

from app.core.config import get_settings

# Catatan: storage in-memory hanya cocok untuk satu proses. Untuk multi-instance gunakan Redis
# (storage_uri="redis://...").
limiter = Limiter(key_func=get_remote_address, default_limits=[get_settings().rate_limit_default])
