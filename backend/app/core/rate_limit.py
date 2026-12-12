import ipaddress

from slowapi import Limiter
from starlette.requests import Request

from app.core.config import get_settings

CLIENT_IP_HEADER = "x-client-ip"


def client_ip(request: Request) -> str:
    """IP pengunjung asli.

    Bila PROXY_SHARED_SECRET aktif, middleware sudah memastikan request datang dari proxy Next.js,
    sehingga header X-Client-IP yang diisi proxy bisa dipercaya. Ini berlaku sama di Vercel (serverless),
    Render, maupun VPS, tanpa bergantung pada rantai X-Forwarded-For milik platform.
    """
    if get_settings().proxy_shared_secret is not None:
        raw = request.headers.get(CLIENT_IP_HEADER, "").strip()
        try:
            return str(ipaddress.ip_address(raw))
        except ValueError:
            pass
    return request.client.host if request.client else "unknown"


# Catatan: storage in-memory hanya akurat per proses/instance. Untuk serverless atau multi-instance
# gunakan Redis (storage_uri="redis://...").
limiter = Limiter(key_func=client_ip, default_limits=[get_settings().rate_limit_default])
