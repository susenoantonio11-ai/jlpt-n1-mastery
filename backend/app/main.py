import hmac
import logging
import re
import time
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware

from app import __version__
from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.rate_limit import limiter

settings = get_settings()
configure_logging(settings.debug)
log = logging.getLogger("app")

_docs = settings.api_docs_enabled
app = FastAPI(title=settings.app_name, version=__version__,
              docs_url="/api/docs" if _docs else None, redoc_url=None,
              openapi_url="/api/openapi.json" if _docs else None)
app.state.limiter = limiter
app.add_middleware(SlowAPIMiddleware)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
PROXY_SECRET_HEADER = "x-proxy-secret"
# Health check boleh dipanggil langsung oleh platform hosting (Render/Docker) tanpa rahasia proxy
PROXY_EXEMPT_PATHS = {f"{settings.api_v1_prefix}/health"}
_proxy_secret = settings.proxy_shared_secret.get_secret_value().encode() if settings.proxy_shared_secret else None
_RID_RE = re.compile(r"[^A-Za-z0-9_.-]")
_max_body = settings.max_request_kb * 1024
# Upload langsung (mode storage lokal) punya batas sendiri: ukuran file + overhead multipart
UPLOAD_PATH_SUFFIX = "/imports/documents"
_max_upload_body = settings.max_upload_mb * 1024 * 1024 + 64 * 1024
# Upload langsung Media Library (mode lokal): audio/video, batas per jenis diperiksa endpoint
MEDIA_UPLOAD_PATH_SUFFIX = "/media/assets/upload"
_max_media_upload_body = 250 * 1024 * 1024 + 64 * 1024
# Hasil transkripsi dari worker VPS (ratusan KB untuk rekaman 1 jam). Batas body Vercel Function 4,5 MB.
WORKER_CALLBACK_PREFIX = f"{settings.api_v1_prefix}/internal/transcriptions/"
_max_worker_body = 4 * 1024 * 1024


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@app.middleware("http")
async def request_context(request: Request, call_next):
    if _proxy_secret is not None and request.url.path not in PROXY_EXEMPT_PATHS:
        given = request.headers.get(PROXY_SECRET_HEADER, "").encode()
        if not hmac.compare_digest(given, _proxy_secret):
            return _error(403, "forbidden", "Akses langsung ke API tidak diizinkan")
    # Proteksi CSRF ringan: request mengubah data dari origin asing ditolak.
    origin = request.headers.get("origin")
    if request.method in UNSAFE_METHODS and origin and origin not in settings.cors_origins:
        return _error(403, "bad_origin", "Origin tidak diizinkan")
    # Tolak body berukuran besar sebelum dibaca (endpoint upload punya batas sendiri)
    length = request.headers.get("content-length")
    path = request.url.path
    limit = (_max_upload_body if path.endswith(UPLOAD_PATH_SUFFIX)
             else _max_media_upload_body if path.endswith(MEDIA_UPLOAD_PATH_SUFFIX)
             else _max_worker_body if path.startswith(WORKER_CALLBACK_PREFIX) else _max_body)
    if length and length.isdigit() and int(length) > limit:
        return _error(413, "payload_too_large", "Ukuran request terlalu besar")
    # Request id dari klien disaring agar tidak bisa menyisipkan baris palsu ke log
    rid = _RID_RE.sub("", request.headers.get("x-request-id", ""))[:64] or uuid.uuid4().hex[:12]
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    response.headers["x-content-type-options"] = "nosniff"
    response.headers["referrer-policy"] = "strict-origin-when-cross-origin"
    if settings.environment == "production":
        response.headers["strict-transport-security"] = "max-age=31536000; includeSubDomains"
    log.info("rid=%s %s %s -> %s %.1fms", rid, request.method, request.url.path, response.status_code,
             (time.perf_counter() - start) * 1000)
    return response


@app.exception_handler(HTTPException)
async def http_exc(_: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "http_error", "message": str(exc.detail)}
    return JSONResponse(status_code=exc.status_code, content={"error": detail}, headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def validation_exc(_: Request, exc: RequestValidationError):
    fields = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"error": {"code": "validation_error", "message": "Input tidak valid", "fields": fields}})


@app.exception_handler(RateLimitExceeded)
async def rate_exc(_: Request, exc: RateLimitExceeded):
    return JSONResponse(status_code=429, content={"error": {"code": "rate_limited", "message": "Terlalu banyak permintaan, coba lagi nanti"}})


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    log.exception("unhandled error: %s", exc)
    return JSONResponse(status_code=500, content={"error": {"code": "internal_error", "message": "Terjadi kesalahan pada server"}})


app.include_router(api_router, prefix=settings.api_v1_prefix)
