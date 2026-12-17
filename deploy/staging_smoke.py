"""Uji ujung ke ujung MANABI di server sungguhan (staging atau produksi) lewat domain publik HTTPS.

Alur yang diuji persis seperti browser: register user uji baru, presign, upload form POST langsung ke
object storage, daftarkan key ke backend, buka file lagi lewat /api/media (signed URL), unggah dokumen,
lalu (opsional) transkripsi audio oleh AI worker sampai selesai beserta topik. Tidak memakai secret
server: hanya akun uji yang dibuat skrip ini.

Pemakaian (dari image backend, yang sudah berisi httpx):
  docker run --rm -v /opt/manabi-next/src/deploy:/x -v /tmp/manabi-smoke:/data manabi-backend:pr69 \
    python /x/staging_smoke.py --base https://staging.manabi.nexstudio.id \
      --audio /data/sample.m4a --image /data/sample.png --doc /data/sample.pdf --transcribe
"""
from __future__ import annotations

import argparse
import hashlib
import mimetypes
import pathlib
import sys
import time
import uuid

import httpx

RESULTS: list[tuple[str, bool, str]] = []
FILES_PREFIX = "https://files."


def check(name: str, ok: bool, detail: str = "") -> bool:
    RESULTS.append((name, ok, detail))
    print(f"{'OK  ' if ok else 'GAGAL'} {name}{': ' + detail if detail else ''}", flush=True)
    return ok


def upload(c: httpx.Client, path: pathlib.Path, scope: str) -> str | None:
    data = path.read_bytes()
    r = c.post("/api/v1/uploads/presign", json={"scope": scope, "filename": path.name, "size_bytes": len(data)})
    if not check(f"presign {scope} {path.name}", r.status_code == 200, f"HTTP {r.status_code} {r.text[:200]}"):
        return None
    form = r.json()
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    # Upload langsung ke bucket tanpa cookie aplikasi, seperti browser ke host files.*
    s3 = httpx.post(form["url"], data=form["fields"], files={"file": (path.name, data, mime)}, timeout=300)
    check(f"upload ke object storage {path.name}", s3.status_code in (200, 201, 204), f"HTTP {s3.status_code} {s3.text[:200]}")
    return form["key"] if s3.status_code < 300 else None


def fetch_back(c: httpx.Client, url: str, expected: bytes, label: str) -> None:
    r = c.get(url, follow_redirects=False)
    if not check(f"{label}: redirect ke signed URL", r.status_code in (302, 307), f"HTTP {r.status_code}"):
        return
    loc = r.headers["location"]
    check(f"{label}: host file benar", loc.startswith(FILES_PREFIX), loc.split("?")[0])
    got = httpx.get(loc, timeout=120)
    same = got.status_code == 200 and hashlib.sha256(got.content).digest() == hashlib.sha256(expected).digest()
    check(f"{label}: isi file identik", same, f"HTTP {got.status_code}, {len(got.content)} byte")
    rng = httpx.get(loc, headers={"Range": "bytes=0-99"}, timeout=60)
    check(f"{label}: Range (seek audio)", rng.status_code == 206, f"HTTP {rng.status_code}")
    bare = httpx.get(loc.split("?")[0], timeout=30)
    check(f"{label}: tanpa tanda tangan ditolak", bare.status_code == 403, f"HTTP {bare.status_code}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--audio", type=pathlib.Path)
    ap.add_argument("--image", type=pathlib.Path)
    ap.add_argument("--doc", type=pathlib.Path)
    ap.add_argument("--transcribe", action="store_true")
    ap.add_argument("--language", default="ja")
    ap.add_argument("--timeout", type=int, default=1200, help="batas tunggu transkripsi (detik)")
    ap.add_argument("--files-prefix", default="https://files.", help="awal URL host file yang diharapkan")
    a = ap.parse_args()
    global FILES_PREFIX
    FILES_PREFIX = a.files_prefix
    c = httpx.Client(base_url=a.base.rstrip("/"), timeout=60)

    check("homepage", c.get("/").status_code in (200, 307), "")
    check("halaman login", c.get("/login").status_code == 200, "")
    h = c.get("/api/v1/health")
    check("health backend lewat frontend", h.status_code == 200 and h.json().get("database") == "ok", h.text[:120])

    email = f"smoke-{uuid.uuid4().hex[:10]}@example.com"
    r = c.post("/api/v1/auth/register", json={"email": email, "password": "SmokeTest-" + uuid.uuid4().hex[:12], "display_name": "Uji Staging"})
    if not check("register + cookie sesi", r.status_code in (200, 201) and bool(c.cookies), f"HTTP {r.status_code} {r.text[:200]}"):
        return summary()
    me = c.get("/api/v1/auth/session")
    check("sesi aktif (/auth/session)", me.status_code == 200, f"HTTP {me.status_code}")
    check("dashboard API", c.get("/api/v1/dashboard/summary").status_code == 200, "")
    check("Media Library API", c.get("/api/v1/media/browse").status_code == 200, "")
    cfg = c.get("/api/v1/imports/config")
    check("mode upload = s3", cfg.status_code == 200 and cfg.json().get("upload_mode") == "s3", cfg.text[:200])

    audio_id = None
    for path, label in ((a.image, "gambar"), (a.audio, "audio")):
        if not path:
            continue
        key = upload(c, path, "media")
        if not key:
            continue
        reg = c.post("/api/v1/media/assets/blob", json={"pathname": key, "filename": path.name, "title": f"Uji {label}", "folder_id": None, "duration_seconds": None})
        if check(f"daftar metadata {label} di Postgres", reg.status_code == 201, f"HTTP {reg.status_code} {reg.text[:200]}"):
            asset = reg.json()
            if label == "audio":
                audio_id = asset["id"]
            fetch_back(c, f"/api/media?id={asset['id']}", path.read_bytes(), label)
            again = c.post("/api/v1/media/assets/blob", json={"pathname": key, "filename": path.name})
            check(f"{label}: key yang sama tidak bisa didaftarkan dua kali", again.status_code == 409, f"HTTP {again.status_code}")

    if a.doc:
        key = upload(c, a.doc, "document")
        if key:
            reg = c.post("/api/v1/imports/documents/blob", json={"pathname": key, "filename": a.doc.name, "folder_id": None})
            if check("daftar dokumen di Postgres", reg.status_code == 201, f"HTTP {reg.status_code} {reg.text[:200]}"):
                doc = reg.json()
                f = c.get(f"/api/v1/imports/documents/{doc['id']}/file?download=true")
                same = f.status_code == 200 and f.content == a.doc.read_bytes()
                check("dokumen bisa diunduh lagi, isi identik", same, f"HTTP {f.status_code}, {len(f.content)} byte")

    if a.transcribe and audio_id:
        r = c.post("/api/v1/media/transcriptions", json={"media_id": audio_id, "language": a.language, "model": "small", "enable_topics": True})
        if check("antre transkripsi", r.status_code == 202, f"HTTP {r.status_code} {r.text[:200]}"):
            job = r.json()
            deadline = time.time() + a.timeout
            status, last = job.get("status"), ""
            while time.time() < deadline and status not in ("done", "completed", "failed", "error", "cancelled"):
                time.sleep(10)
                j = c.get(f"/api/v1/media/transcriptions/{job['id']}").json()
                status = j.get("status")
                cur = f"{status} {j.get('progress', '')}"
                if cur != last:
                    print(f"     transkripsi: {cur}", flush=True)
                    last = cur
            if check("transkripsi selesai oleh AI worker", status in ("done", "completed"), f"status akhir {status}"):
                res = c.get(f"/api/v1/media/transcriptions/{job['id']}/result")
                body = res.json() if res.status_code == 200 else {}
                text = body.get("full_text") or ""
                check("hasil transkrip berisi teks", res.status_code == 200 and len(text.strip()) > 0, text[:80])
                tp = c.get(f"/api/v1/media/transcriptions/{job['id']}/topics")
                n = len(tp.json().get("topics", [])) if tp.status_code == 200 else 0
                check("segmentasi topik tersedia", tp.status_code == 200, f"{n} topik")

    out = c.post("/api/v1/auth/logout")
    check("logout", out.status_code in (200, 204), f"HTTP {out.status_code}")
    check("setelah logout sesi habis", c.get("/api/v1/auth/session").status_code == 401, "")
    return summary()


def summary() -> int:
    bad = [n for n, ok, _ in RESULTS if not ok]
    print(f"\nRingkasan: {len(RESULTS) - len(bad)} OK, {len(bad)} gagal" + (f" -> {', '.join(bad)}" if bad else ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
