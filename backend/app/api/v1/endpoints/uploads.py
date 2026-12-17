"""Upload langsung browser -> object storage S3 di VPS Awan.

Alur: (1) POST /uploads/presign -> form POST bertanda tangan untuk satu key di folder milik user, dengan tipe
konten dan batas ukuran yang dikunci policy. (2) Browser mengirim file langsung ke bucket (backend tidak
memegang isi file). (3) Browser mendaftarkan key ke POST /media/assets/blob atau /imports/documents/blob,
dan backend memeriksa ulang pemilik path, ukuran, tipe, dan magic bytes sebelum menyimpan metadata.
"""
from fastapi import APIRouter, HTTPException, Request

from app.api.deps import AdminUser, CurrentUser
from app.core.config import get_settings
from app.core.rate_limit import limiter
from app.schemas.uploads import PresignIn, PresignOut
from app.services import media_service
from app.services.document_reader import ALLOWED_EXT, MIME_BY_EXT, ext_of
from app.services.storage import StorageError, get_storage, media_prefix, new_key, user_prefix

router = APIRouter(prefix="/uploads", tags=["uploads"])


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


@router.post("/presign", response_model=PresignOut)
@limiter.limit("60/minute")
def presign(request: Request, body: PresignIn, user: AdminUser):
    s = get_settings()
    if s.resolved_storage_backend != "s3":
        raise _err(400, "s3_disabled", "Upload langsung ke object storage belum dikonfigurasi di server")
    if body.scope == "media":
        _, mime, limit = media_service.upload_limit_bytes(body.filename)
        prefix = media_prefix(user.id)
    else:
        ext = ext_of(body.filename)
        if ext not in ALLOWED_EXT:
            raise _err(422, "unsupported_type",
                       "Format tidak didukung. Gunakan PDF, DOCX, DOC, PPTX, XLSX, TXT, JPG, atau PNG.")
        mime, limit, prefix = MIME_BY_EXT[ext], s.max_upload_mb * 1024 * 1024, user_prefix(user.id)
    if body.size_bytes > limit:
        raise _err(413, "file_too_large", f"Ukuran file maksimal {limit // (1024 * 1024)} MB")
    key = new_key(prefix, body.filename)
    try:
        storage = get_storage("s3")
        form = storage.presign_upload(key, mime, limit)
    except StorageError as e:
        raise _err(503, "storage_unavailable", "Object storage tidak tersedia") from e
    return PresignOut(url=form["url"], fields={k: str(v) for k, v in form["fields"].items()}, key=key,
                      expires_in=storage.upload_ttl, max_bytes=limit)
