"""Media Library: folder, audio, video, dan gambar milik user (terutama untuk soal 聴解/choukai).

Di produksi file diupload browser langsung ke object storage S3 di VPS Awan (key media/{user_id}/...) memakai
form POST bertanda tangan, lalu didaftarkan ke sini. Backend hanya membaca metadata (HEAD) dan beberapa byte
awal (cek magic bytes), sehingga file besar tidak pernah dimuat ke RAM backend. Postgres menyimpan metadata saja.
Di development file dikirim multipart ke backend dan disimpan di disk lokal.
"""
import uuid

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Document, MediaAsset, MediaFolder, Question, User
from app.models.enums import MediaKind
from app.schemas.media import (
    AssetBlobIn, AssetLocation, AssetOut, AssetPatch, BrowseOut, CatalogItem, FolderCrumb, FolderDocument, FolderIn, FolderOption, FolderOut,
    FolderPatch, LibraryCard, LibraryLevel, LibraryOut, LibrarySection, MaterialUse,
)
from app.services.question_service import visible_clause
from app.services.storage import StorageError, get_storage, media_prefix, safe_name

MEDIA_MAX_MB = 150
IMAGE_MAX_MB = 15
# Video hanya sebagai sumber transkripsi. Untuk rekaman panjang lebih hemat upload audio (MP3 60 menit ~60 MB).
# Batas ini juga dipakai policy upload langsung ke S3 dan worker (MAX_MEDIA_BYTES 300 MB).
VIDEO_MAX_MB = 250
MAX_DEPTH = 5

# ekstensi -> (jenis, mime). Harus sama dengan frontend/src/lib/upload-types.ts (MEDIA_MIME_BY_EXT)
MEDIA_TYPES: dict[str, tuple[MediaKind, str]] = {
    "mp3": (MediaKind.AUDIO, "audio/mpeg"),
    "m4a": (MediaKind.AUDIO, "audio/mp4"),
    "wav": (MediaKind.AUDIO, "audio/wav"),
    "ogg": (MediaKind.AUDIO, "audio/ogg"),
    "mp4": (MediaKind.VIDEO, "video/mp4"),
    "webm": (MediaKind.VIDEO, "video/webm"),
    "mov": (MediaKind.VIDEO, "video/quicktime"),
    "jpg": (MediaKind.IMAGE, "image/jpeg"),
    "jpeg": (MediaKind.IMAGE, "image/jpeg"),
    "png": (MediaKind.IMAGE, "image/png"),
    "webp": (MediaKind.IMAGE, "image/webp"),
}
MIME_ALIASES = {"audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4", "audio/x-wav": "audio/wav",
                "audio/wave": "audio/wav", "audio/mp3": "audio/mpeg"}


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _ext(name: str) -> str:
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def classify(filename: str) -> tuple[MediaKind, str]:
    t = MEDIA_TYPES.get(_ext(filename))
    if t is None:
        raise _err(415, "unsupported_media",
                   "Format tidak didukung. Audio: mp3, m4a, wav, ogg. Video: mp4, webm, mov. Gambar: jpg, png, webp.")
    return t


def _limit(kind: MediaKind) -> int:
    mb = {MediaKind.AUDIO: MEDIA_MAX_MB, MediaKind.VIDEO: VIDEO_MAX_MB}.get(kind, IMAGE_MAX_MB)
    return mb * 1024 * 1024


def sniff_ok(data: bytes, mime: str) -> bool:
    """Cek magic bytes agar file bukan sekadar diganti ekstensinya."""
    h = data[:16]
    return {
        "audio/mpeg": h[:3] == b"ID3" or (len(h) > 1 and h[0] == 0xFF and (h[1] & 0xE0) == 0xE0),
        "audio/mp4": h[4:8] == b"ftyp",
        "audio/wav": h[:4] == b"RIFF" and h[8:12] == b"WAVE",
        "audio/ogg": h[:4] == b"OggS",
        "video/mp4": h[4:8] == b"ftyp",
        "video/quicktime": h[4:8] in (b"ftyp", b"moov", b"wide", b"mdat", b"free"),
        "video/webm": h[:4] == b"\x1a\x45\xdf\xa3",
        "image/jpeg": h[:3] == b"\xff\xd8\xff",
        "image/png": h[:8] == b"\x89PNG\r\n\x1a\n",
        "image/webp": h[:4] == b"RIFF" and h[8:12] == b"WEBP",
    }.get(mime, False)


# ------------------------------------------------------------------ folder

def own_folder(db: Session, user: User, folder_id: uuid.UUID) -> MediaFolder:
    f = db.get(MediaFolder, folder_id)
    if f is None or f.owner_id != user.id:
        raise _err(404, "folder_not_found", "Folder tidak ditemukan")
    return f


def _path(db: Session, f: MediaFolder) -> list[MediaFolder]:
    out = [f]
    while out[0].parent_id is not None and len(out) < MAX_DEPTH + 2:
        out.insert(0, db.get(MediaFolder, out[0].parent_id))
    return out


def _folder_out(db: Session, folders: list[MediaFolder]) -> list[FolderOut]:
    ids = [f.id for f in folders]
    if not ids:
        return []
    assets = dict(db.execute(select(MediaAsset.folder_id, func.count()).where(MediaAsset.folder_id.in_(ids))
                             .group_by(MediaAsset.folder_id)).all())
    subs = dict(db.execute(select(MediaFolder.parent_id, func.count()).where(MediaFolder.parent_id.in_(ids))
                           .group_by(MediaFolder.parent_id)).all())
    docs = dict(db.execute(select(Document.folder_id, func.count()).where(
        Document.folder_id.in_(ids), Document.deleted_at.is_(None)).group_by(Document.folder_id)).all())
    qs = dict(db.execute(select(Question.folder_id, func.count()).where(
        Question.folder_id.in_(ids), Question.deleted_at.is_(None)).group_by(Question.folder_id)).all())
    return [FolderOut(id=f.id, parent_id=f.parent_id, name=f.name, description=f.description,
                      asset_count=assets.get(f.id, 0), folder_count=subs.get(f.id, 0),
                      document_count=docs.get(f.id, 0), question_count=qs.get(f.id, 0), created_at=f.created_at,
                      jlpt_level=f.jlpt_level)
            for f in folders]


def folder_name_map(db: Session, ids) -> dict[uuid.UUID, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return dict(db.execute(select(MediaFolder.id, MediaFolder.name).where(MediaFolder.id.in_(ids))).all())


def all_folders(db: Session, user: User) -> list[FolderOption]:
    """Semua folder user dalam bentuk datar dengan path lengkap, untuk pilihan folder."""
    folders = list(db.scalars(select(MediaFolder).where(MediaFolder.owner_id == user.id)))
    by_id = {f.id: f for f in folders}
    outs = {o.id: o for o in _folder_out(db, folders)}

    def path(f: MediaFolder) -> str:
        names, cur, n = [], f, 0
        while cur is not None and n <= MAX_DEPTH + 1:
            names.insert(0, cur.name)
            cur, n = by_id.get(cur.parent_id) if cur.parent_id else None, n + 1
        return " / ".join(names)

    res = [FolderOption(id=f.id, name=f.name, path=path(f), question_count=outs[f.id].question_count,
                        document_count=outs[f.id].document_count) for f in folders]
    return sorted(res, key=lambda o: o.path.lower())


def create_folder(db: Session, user: User, body: FolderIn) -> MediaFolder:
    if body.parent_id is not None:
        parent = own_folder(db, user, body.parent_id)
        if len(_path(db, parent)) >= MAX_DEPTH:
            raise _err(422, "folder_too_deep", f"Folder maksimal {MAX_DEPTH} tingkat")
    dup = db.scalar(select(MediaFolder.id).where(
        MediaFolder.owner_id == user.id, func.lower(MediaFolder.name) == body.name.lower(),
        MediaFolder.parent_id.is_(None) if body.parent_id is None else MediaFolder.parent_id == body.parent_id))
    if dup:
        raise _err(409, "folder_exists", "Sudah ada folder dengan nama itu di sini")
    f = MediaFolder(owner_id=user.id, parent_id=body.parent_id, name=body.name, description=body.description,
                    jlpt_level=body.jlpt_level)
    db.add(f)
    db.flush()
    return f


def patch_folder(db: Session, user: User, folder_id: uuid.UUID, body: FolderPatch) -> MediaFolder:
    f = own_folder(db, user, folder_id)
    if body.name is not None and body.name.strip():
        f.name = body.name.strip()
    if body.description is not None:
        f.description = body.description.strip() or None
    if "jlpt_level" in body.model_fields_set:
        f.jlpt_level = body.jlpt_level
    db.flush()
    return f


def delete_folder(db: Session, user: User, folder_id: uuid.UUID) -> None:
    f = own_folder(db, user, folder_id)
    busy = db.scalar(select(func.count()).select_from(MediaAsset).where(MediaAsset.folder_id == f.id)) or 0
    busy += db.scalar(select(func.count()).select_from(MediaFolder).where(MediaFolder.parent_id == f.id)) or 0
    busy += db.scalar(select(func.count()).select_from(Document).where(
        Document.folder_id == f.id, Document.deleted_at.is_(None))) or 0
    busy += db.scalar(select(func.count()).select_from(Question).where(
        Question.folder_id == f.id, Question.deleted_at.is_(None))) or 0
    if busy:
        raise _err(409, "folder_not_empty",
                   "Folder masih berisi file, dokumen, soal, atau subfolder. Pindahkan atau hapus isinya dulu.")
    db.delete(f)


def browse(db: Session, user: User, folder_id: uuid.UUID | None, kind: MediaKind | None = None) -> BrowseOut:
    folder = own_folder(db, user, folder_id) if folder_id else None
    folders = list(db.scalars(select(MediaFolder).where(
        MediaFolder.owner_id == user.id,
        MediaFolder.parent_id == folder_id if folder_id else MediaFolder.parent_id.is_(None)).order_by(MediaFolder.name)))
    stmt = select(MediaAsset).where(MediaAsset.owner_id == user.id,
                                    MediaAsset.folder_id == folder_id if folder_id else MediaAsset.folder_id.is_(None))
    if kind:
        stmt = stmt.where(MediaAsset.kind == kind)
    assets = list(db.scalars(stmt.order_by(MediaAsset.title)))
    documents: list[FolderDocument] = []
    qcount = 0
    if folder:
        docs = list(db.scalars(select(Document).where(
            Document.owner_id == user.id, Document.folder_id == folder.id, Document.deleted_at.is_(None))
            .order_by(Document.created_at.desc())))
        per_doc = dict(db.execute(select(Question.source_document_id, func.count()).where(
            Question.source_document_id.in_([d.id for d in docs] or [uuid.uuid4()]), Question.deleted_at.is_(None))
            .group_by(Question.source_document_id)).all())
        from app.services.content_access import usage
        duses = usage(db, document_ids=[d.id for d in docs])
        documents = [FolderDocument(id=d.id, filename=d.original_filename, mime_type=d.mime_type,
                                    status=str(d.status.value if hasattr(d.status, "value") else d.status),
                                    page_count=d.page_count, question_count=per_doc.get(d.id, 0),
                                    created_at=d.created_at,
                                    used_in=[MaterialUse(material_id=u.material_id, title=u.title,
                                                         publish_status=u.publish_status, role=u.role)
                                             for u in duses.get(d.id, [])]) for d in docs]
        qcount = db.scalar(select(func.count()).select_from(Question).where(
            Question.folder_id == folder.id, Question.deleted_at.is_(None))) or 0
    return BrowseOut(
        folder=_folder_out(db, [folder])[0] if folder else None,
        path=[FolderCrumb(id=p.id, name=p.name) for p in _path(db, folder)] if folder else [],
        folders=_folder_out(db, folders), assets=_assets_out(db, assets), documents=documents,
        question_count=qcount)


# ------------------------------------------------------------------ asset

def _assets_out(db: Session, assets: list[MediaAsset]) -> list[AssetOut]:
    ids = [a.id for a in assets]
    if not ids:
        return []
    used: dict[uuid.UUID, int] = {}
    for col in (Question.audio_asset_id, Question.image_asset_id):
        for aid, n in db.execute(select(col, func.count()).where(col.in_(ids), Question.deleted_at.is_(None)).group_by(col)):
            used[aid] = used.get(aid, 0) + n
    from app.services.content_access import usage
    uses = usage(db, media_ids=ids)
    return [AssetOut.model_validate(a).model_copy(update={
        "question_count": used.get(a.id, 0),
        "used_in": [MaterialUse(material_id=u.material_id, title=u.title, publish_status=u.publish_status, role=u.role)
                    for u in uses.get(a.id, [])]}) for a in assets]


def published_catalog(db: Session, user: User, q: str | None, file_type: str | None) -> list[CatalogItem]:
    """Media Library bagi semua user: file dari materi published (baca-saja). File milik sendiri tetap di browse."""
    from app.models.learning_material import LearningMaterial
    from app.services import learning_material_service as lms
    mats = list(db.scalars(select(LearningMaterial).where(LearningMaterial.publish_status == "published")
                           .order_by(LearningMaterial.published_at.desc().nulls_last())))
    if not mats:
        return []
    facts = lms._Facts(db, user, mats, include_unverified=False)
    folders = lms._folders(db, user, {m.owner_id for m in mats})
    needle = (q or "").strip().lower()
    out: list[CatalogItem] = []
    for m in mats:
        mo = lms._out(m, facts, folders)
        if mo is None:
            continue
        for f in lms.package_files(db, m):
            if file_type and f.file_type != file_type:
                continue
            if needle and needle not in f.title.lower() and needle not in mo.title.lower():
                continue
            out.append(CatalogItem(source=f.source, file_id=f.file_id, title=f.title, file_type=f.file_type,
                                   mime_type=f.mime_type, size_bytes=f.size_bytes, duration_seconds=f.duration_seconds,
                                   page_count=f.page_count, role=f.role, material_id=m.id, material_title=mo.title,
                                   jlpt_level=mo.jlpt_level, category=mo.category, published_at=m.published_at))
    return out


def jlpt_library(db: Session, user: User, level: int | None, q: str | None,
                 category: str | None) -> LibraryOut:
    """Media Library: katalog informasi materi PUBLISHED, dikelompokkan JLPT N5-N1 dari level yang dipilih admin
    di Content Studio (sumber kebenaran). Materi tanpa level tidak masuk library. Hanya ringkasan jumlah soal
    (dari record soal yang tersimpan dan layak dikerjakan), tanpa isi soal."""
    from app.models.learning_material import LearningMaterial
    from app.services import jlpt_sections
    from app.services import learning_material_service as lms
    mats = list(db.scalars(select(LearningMaterial).where(
        LearningMaterial.publish_status == "published", ~lms._package_children())
        .order_by(LearningMaterial.published_at.desc().nulls_last())))
    cards: list[LibraryCard] = []
    if mats:
        facts = lms._Facts(db, user, mats, include_unverified=False)
        folders = lms._folders(db, user, {m.owner_id for m in mats})
        for m in mats:
            mo = lms._out(m, facts, folders)
            if mo is None or not mo.jlpt_level:
                continue
            counts = {c: n for c, n in facts.category_counts(m, gradable=True).items() if n}
            files = lms.package_files(db, m)
            types = sorted({f.file_type for f in files})
            cards.append(LibraryCard(
                material_id=m.id, title=mo.title, description=m.description, jlpt_level=mo.jlpt_level,
                source_note=m.source_note, language=m.language, folder_path=mo.folder_path, asset_types=types,
                file_count=len(files), question_total=sum(counts.values()), category_counts=counts,
                sections=[LibrarySection(**x) for x in jlpt_sections.section_counts(mo.jlpt_level, counts)],
                views=list(mo.views), published_at=m.published_at))
    levels = [LibraryLevel(level=lv, count=sum(1 for c in cards if c.jlpt_level == lv)) for lv in (5, 4, 3, 2, 1)]
    needle = (q or "").strip().lower()
    out = [c for c in cards if (level is None or c.jlpt_level == level)
           and (not category or c.category_counts.get(category))
           and (not needle or needle in c.title.lower() or needle in (c.source_note or "").lower()
                or needle in (c.folder_path or "").lower())]
    return LibraryOut(mapping_version=jlpt_sections.MAPPING_VERSION, levels=levels, items=out)


def search_assets(db: Session, user: User, kind: MediaKind | None, q: str | None, limit: int) -> list[AssetOut]:
    stmt = select(MediaAsset).where(MediaAsset.owner_id == user.id)
    if kind:
        stmt = stmt.where(MediaAsset.kind == kind)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(MediaAsset.title.ilike(like), MediaAsset.filename.ilike(like)))
    return _assets_out(db, list(db.scalars(stmt.order_by(MediaAsset.created_at.desc()).limit(limit))))


def own_asset(db: Session, user: User, asset_id: uuid.UUID, kind: MediaKind | None = None) -> MediaAsset:
    a = db.get(MediaAsset, asset_id)
    if a is None or a.owner_id != user.id:
        raise _err(404, "media_not_found", "File media tidak ditemukan")
    if kind is not None and a.kind != kind:
        label = "audio" if kind == MediaKind.AUDIO else "gambar"
        raise _err(422, "media_wrong_kind", f"File yang dipilih bukan {label}")
    return a


def readable_asset(db: Session, user: User, asset_id: uuid.UUID) -> MediaAsset:
    """Pemilik, atau user yang bisa melihat soal yang memakai media ini (mis. soal contoh sistem)."""
    a = db.get(MediaAsset, asset_id)
    if a is None:
        raise _err(404, "media_not_found", "File media tidak ditemukan")
    if a.owner_id == user.id:
        return a
    from app.services.content_access import is_published
    if is_published(db, media_id=a.id):
        return a  # bagian materi yang diterbitkan admin (Content Studio)
    used = db.scalar(select(Question.id).where(
        or_(Question.audio_asset_id == a.id, Question.image_asset_id == a.id), visible_clause(user.id)).limit(1))
    if used is None:
        raise _err(404, "media_not_found", "File media tidak ditemukan")
    return a


def _new_asset(db: Session, user: User, *, filename: str, title: str | None, folder_id: uuid.UUID | None,
               kind: MediaKind, mime: str, size: int, backend: str, key: str,
               duration: float | None) -> MediaAsset:
    a = MediaAsset(owner_id=user.id, folder_id=folder_id, kind=kind, title=(title or filename.rsplit(".", 1)[0])[:160],
                   filename=filename[:255], mime_type=mime, size_bytes=size, storage_backend=backend,
                   storage_key=key, duration_seconds=duration)
    db.add(a)
    db.flush()
    from app.services.learning_material_service import register_media
    register_media(db, a)  # audio/video otomatis jadi Learning Material (idempotent)
    return a


def upload_limit_bytes(filename: str) -> tuple[MediaKind, str, int]:
    """Jenis, mime, dan batas ukuran untuk policy upload langsung ke object storage."""
    kind, mime = classify(filename)
    return kind, mime, _limit(kind)


def register_blob(db: Session, user: User, body: AssetBlobIn) -> MediaAsset:
    """Daftarkan file yang sudah diupload browser langsung ke object storage (s3) atau Vercel Blob."""
    backend = get_settings().resolved_storage_backend
    if backend not in ("s3", "vercel_blob"):
        raise _err(400, "blob_disabled", "Upload langsung ke object storage belum dikonfigurasi di server")
    if not body.pathname.startswith(media_prefix(user.id)) or ".." in body.pathname:
        raise _err(403, "forbidden", "File bukan milik akun ini")
    if db.scalar(select(MediaAsset.id).where(MediaAsset.storage_key == body.pathname).limit(1)) is not None:
        raise _err(409, "already_registered", "File ini sudah terdaftar")
    if body.folder_id:
        own_folder(db, user, body.folder_id)
    kind, mime = classify(body.filename)
    storage = get_storage(backend)
    try:
        size, ctype = storage.head(body.pathname)
    except StorageError as e:
        raise _err(404, "blob_not_found", "File upload tidak ditemukan. Ulangi upload.") from e
    ctype = MIME_ALIASES.get(ctype or "", ctype or "")
    ok = size > 0 and size <= _limit(kind) and (not ctype or ctype == mime)
    if ok and backend == "s3":
        try:
            ok = sniff_ok(storage.read_head(body.pathname, 64), mime)
        except StorageError:
            ok = False
    if not ok:
        try:
            storage.delete(body.pathname)
        except StorageError:
            pass
        raise _err(422, "media_rejected", "Ukuran, tipe, atau isi file tidak sesuai")
    return _new_asset(db, user, filename=body.filename, title=body.title, folder_id=body.folder_id, kind=kind,
                      mime=mime, size=size, backend=backend, key=body.pathname, duration=body.duration_seconds)


def upload_local(db: Session, user: User, filename: str, data: bytes, title: str | None, folder_id: uuid.UUID | None,
                 duration: float | None) -> MediaAsset:
    backend = get_settings().resolved_storage_backend
    if backend != "local":
        raise _err(400, "use_blob_upload", "Di server ini file media diupload langsung ke object storage")
    if folder_id:
        own_folder(db, user, folder_id)
    kind, mime = classify(filename)
    if not data:
        raise _err(422, "empty_file", "File kosong")
    if len(data) > _limit(kind):
        raise _err(413, "file_too_large", "File terlalu besar")
    if not sniff_ok(data, mime):
        raise _err(422, "media_rejected", "Isi file tidak cocok dengan ekstensinya")
    key = get_storage("local").put(user.id, safe_name(filename), data, prefix=media_prefix(user.id))
    return _new_asset(db, user, filename=filename, title=title, folder_id=folder_id, kind=kind, mime=mime,
                      size=len(data), backend="local", key=key, duration=duration)


def patch_asset(db: Session, user: User, asset_id: uuid.UUID, body: AssetPatch) -> MediaAsset:
    a = own_asset(db, user, asset_id)
    if body.title is not None and body.title.strip():
        a.title = body.title.strip()
    if body.move:
        if body.folder_id:
            own_folder(db, user, body.folder_id)
        a.folder_id = body.folder_id
    if body.transcript_ja is not None:
        new = body.transcript_ja.strip() or None
        if new != a.transcript_ja:
            a.transcript_ja = new
            # Skrip diedit manual: tandai sebagai tulisan user. Segmen AI dibuang agar tidak beda isi.
            a.transcript_origin = "user" if new else None
            a.transcript_segments = None
    if body.note is not None:
        a.note = body.note.strip() or None
    if body.duration_seconds is not None:
        a.duration_seconds = body.duration_seconds
    db.flush()
    return a


def delete_asset(db: Session, user: User, asset_id: uuid.UUID) -> None:
    a = own_asset(db, user, asset_id)
    from app.services.content_access import guard_delete
    guard_delete(db, media_id=a.id)
    backend, key = a.storage_backend, a.storage_key
    db.delete(a)
    db.flush()
    try:
        get_storage(backend).delete(key)
    except StorageError:
        pass


def signed_url(backend: str, key: str, filename: str | None, mime: str | None) -> str | None:
    """URL GET bertanda tangan berumur pendek (hanya backend s3). Dibuat setelah cek hak akses."""
    if backend != "s3":
        return None
    try:
        return get_storage("s3").presign_get(key, filename=filename, mime=mime)
    except StorageError as e:
        raise _err(503, "storage_unavailable", "Object storage tidak tersedia") from e


def locate(db: Session, user: User, asset_id: uuid.UUID) -> AssetLocation:
    a = readable_asset(db, user, asset_id)
    return AssetLocation(storage_backend=a.storage_backend, storage_key=a.storage_key, mime_type=a.mime_type,
                         filename=a.filename, url=signed_url(a.storage_backend, a.storage_key, a.filename, a.mime_type))


def asset_out(db: Session, a: MediaAsset) -> AssetOut:
    return _assets_out(db, [a])[0]
