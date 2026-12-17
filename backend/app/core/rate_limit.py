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


# Storage in-memory hanya akurat per proses. Di VPS Awan isi RATE_LIMIT_STORAGE_URI=redis://redis:6379/1
# agar batas berlaku bersama untuk semua worker uvicorn. Bila Redis sedang mati, limiter tidak memblokir
# request (swallow_errors) agar login tetap jalan, dan kejadian itu tercatat di log.
_s = get_settings()
limiter = Limiter(key_func=client_ip, default_limits=[_s.rate_limit_default],
                  storage_uri=_s.rate_limit_storage_uri or "memory://",
                  swallow_errors=bool(_s.rate_limit_storage_uri))
