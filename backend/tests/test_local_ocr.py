"""OCR lokal PDF scan/gambar tanpa API AI eksternal: OCR nyata (Tesseract jpn), pesan instalasi yang jelas,
dan alur produksi lewat AI Worker VPS (dispatch -> start -> hasil per halaman -> review), termasuk idempotensi."""
import io
import os
import uuid

import pytest
from pydantic import SecretStr

from app.core.config import get_settings
from app.models import ExtractionJob
from app.services import local_ocr, ocr_dispatch
from tests.conftest import register_admin as register
from tests.test_imports import SAMPLE, _upload, no_ai  # noqa: F401

API = "/api/v1/imports"
DOCS = "/api/v1/internal/documents"
CB = "c" * 40
H = {"Authorization": f"Bearer {CB}"}
FONTS = ["/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
         "/usr/share/fonts/truetype/fonts-japanese-gothic.ttf"]


def _font():
    return next((f for f in FONTS if os.path.exists(f)), None)


real_ocr = pytest.mark.skipif(not local_ocr.detect("tesseract", "jpn+eng").available or _font() is None,
                              reason="Tesseract jpn atau font Jepang tidak terpasang")


def _scan(kind: str = "pdf") -> bytes:
    """Halaman soal Jepang sebagai GAMBAR (tanpa text layer), seperti hasil scan."""
    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.truetype(_font(), 34)
    img = Image.new("L", (1654, 2339), 255)
    d = ImageDraw.Draw(img)
    for i, line in enumerate(SAMPLE.splitlines()):
        d.text((100, 120 + i * 60), line, font=font, fill=0)
    buf = io.BytesIO()
    if kind == "pdf":
        img.convert("RGB").save(buf, "PDF", resolution=200)
    else:
        img.save(buf, "PNG")
    return buf.getvalue()


def _run_rule(client, doc_id):
    r = client.post(f"{API}/documents/{doc_id}/jobs", json={"rights_confirmed": True, "use_ai": False})
    assert r.status_code == 201, r.text
    job = r.json()
    for _ in range(10):
        if job["status"] not in ("queued", "extracting", "detecting", "structuring"):
            break
        job = client.post(f"{API}/jobs/{job['id']}/step").json()
    return job


def test_normalize_ocr_text_repairs_tesseract_spacing():
    raw = ("1.彼は忙しい(。) 、毎日ジム に 通っている 。\n1.にもかかわらず2.からには 3.ものの4.どころか\n"
           "①なしには②ばかりか\n1-13-1\n①なしには\n@ばか りか\n@ のみならず\n④をよそに")
    out = local_ocr.normalize_ocr_text(raw).splitlines()
    assert out[0] == "1. 彼は忙しい（　　）、毎日ジムに通っている。"
    assert out[1] == "1. にもかかわらず 2. からには 3. ものの 4. どころか"
    assert out[2] == "① なしには ② ばかりか"
    assert out[3] == "1-13-1"  # baris kunci tidak diubah
    # ②/③ yang terbaca "@" dipulihkan dari urutan daftar pilihan per baris
    assert out[4:] == ["① なしには", "② ばかりか", "③ のみならず", "④ をよそに"]


@real_ocr
def test_scanned_pdf_is_read_by_local_ocr_without_ai(client, no_ai, db):
    register(client)
    doc = _upload(client, name="10-7.pdf", data=_scan("pdf")).json()
    job = _run_rule(client, doc["id"])
    assert job["status"] == "awaiting_review", job
    unit = job["units"][0]
    assert unit["kind"] == "scan" and unit["method"] == "local_ocr" and unit["status"] == "done"
    assert unit["ocr_confidence"] and unit["ocr_confidence"] > 0.6
    assert unit["ocr_engine"].startswith("tesseract-") and "jpn" in unit["ocr_engine"]
    assert job["llm_provider"] is None  # tidak ada API AI eksternal
    items = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    stems = [c["data"]["stem_ja"] for c in items]
    assert len(items) == 3 and any("毎日ジムに通っている" in s for s in stems)
    q1 = next(c for c in items if c["number"] == "1")
    assert q1["data"]["options"] == ["にもかかわらず", "からには", "ものの", "どころか"]
    # kunci dari daftar 解答 di dokumen (1-1), bukan dikarang
    assert q1["answer_source"] == "document" and q1["data"]["correct_position"] == 1
    row = db.get(ExtractionJob, uuid.UUID(job["id"]))
    assert row.ocr_engine.startswith("tesseract-") and "社長の許可" in row.raw_text


@real_ocr
def test_japanese_image_is_read_by_local_ocr(client, no_ai):
    register(client)
    doc = _upload(client, name="soal.png", data=_scan("png")).json()
    job = _run_rule(client, doc["id"])
    assert job["units"][0]["method"] == "local_ocr" and job["units"][0]["status"] == "done"
    assert len(client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]) == 3


def test_missing_ocr_engine_gives_setup_error_not_activate_ai(client, no_ai, monkeypatch):
    monkeypatch.setattr(local_ocr, "detect", lambda *a: local_ocr.OcrStatus(
        False, None, None, "Paket bahasa Jepang OCR (tesseract-ocr-jpn) belum terpasang. " + local_ocr.SETUP_HINT))
    register(client)
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    doc = _upload(client, name="scan.png", data=png).json()
    r = client.post(f"{API}/documents/{doc['id']}/jobs", json={"rights_confirmed": True, "use_ai": False})
    body = r.json()["error"]
    assert r.status_code == 422 and body["code"] == "ocr_unavailable"
    assert "tesseract-ocr-jpn" in body["message"] and "Aktifkan AI" not in body["message"]
    cfg = client.get(f"{API}/config").json()
    assert cfg["local_ocr_available"] is False and "tesseract-ocr-jpn" in cfg["local_ocr_message"]


# ------------------------------------------------------------------ produksi: AI Worker VPS lewat antrean

class _Calls:
    def __init__(self):
        self.items = []

    def __call__(self, url, json=None, headers=None, timeout=None):
        self.items.append({"url": url, "json": json})

        class R:
            status_code = 202
        return R()


@pytest.fixture
def worker(no_ai, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "ai_worker_url", "https://ai-worker.test")
    monkeypatch.setattr(s, "ai_worker_token", SecretStr("a" * 40))
    monkeypatch.setattr(s, "ai_worker_callback_token", SecretStr(CB))
    calls = _Calls()
    monkeypatch.setattr(ocr_dispatch.httpx, "post", calls)
    # Backend tidak menjalankan OCR sendiri di mode worker
    monkeypatch.setattr(local_ocr, "ocr_page", lambda *a, **k: pytest.fail("OCR tidak boleh jalan di backend"))
    return calls


def _start_scan_job(client):
    register(client)
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    doc = _upload(client, name="scan.png", data=png).json()
    r = client.post(f"{API}/documents/{doc['id']}/jobs", json={"rights_confirmed": True, "use_ai": False})
    assert r.status_code == 201, r.text
    return r.json(), png


def test_worker_flow_dispatch_page_results_and_idempotency(client, worker, db):
    job, png = _start_scan_job(client)
    jid = job["id"]
    # Job dikirim ke worker-api (antrean Redis/Celery), bukan dikerjakan backend/browser
    assert [c["url"] for c in worker.items] == ["https://ai-worker.test/v1/documents"]
    assert worker.items[0]["json"] == {"job_id": jid, "run": 1}
    # Polling step dari browser tidak memproses halaman scan
    assert client.post(f"{API}/jobs/{jid}/step").json()["status"] == "extracting"
    assert len(worker.items) == 1  # tidak dikirim ulang selama worker belum basi

    assert client.post(f"{DOCS}/{jid}/start", json={"run": 1}).status_code == 401  # tanpa token worker
    assert client.post(f"{DOCS}/{jid}/start", json={"run": 2}, headers=H).status_code == 409  # run asing
    st = client.post(f"{DOCS}/{jid}/start", json={"run": 1, "worker_id": "awan-1"}, headers=H).json()
    assert st["pages"] == [{"index": 0, "page": 1}] and st["mime_type"] == "image/png"
    assert client.get(st["url"], headers=H).content == png  # dev: file dilayani backend dengan token worker

    raw = SAMPLE.replace("1. 彼は", "1.彼は").replace("1. にもかかわらず  2. からには  3. ものの  4. どころか",
                                                     "1.にもかかわらず2.からには 3.ものの4.どころか")
    r = client.post(f"{DOCS}/{jid}/page", headers=H, json={
        "run": 1, "index": 0, "text": raw, "confidence": 0.91, "engine": "tesseract-5.3.0 jpn+eng"})
    assert r.status_code == 200 and r.json()["cancel"] is False
    done = client.get(f"{API}/jobs/{jid}").json()
    assert done["status"] == "awaiting_review"
    assert done["units"][0]["ocr_engine"] == "tesseract-5.3.0 jpn+eng" and done["units"][0]["ocr_confidence"] == 0.91
    items = client.get(f"{API}/jobs/{jid}/candidates").json()["items"]
    assert len(items) == 3
    # Callback ganda (retry worker) tidak menggandakan soal
    again = client.post(f"{DOCS}/{jid}/page", headers=H, json={"run": 1, "index": 0, "text": raw})
    assert again.status_code == 409
    assert len(client.get(f"{API}/jobs/{jid}/candidates").json()["items"]) == 3
    row = db.get(ExtractionJob, uuid.UUID(jid))
    db.refresh(row)
    assert row.ocr_engine == "ai-worker:tesseract-5.3.0 jpn+eng" and row.meta["ocr"]["status"] == "done"


def test_worker_missing_tesseract_fails_with_setup_message(client, worker, db):
    job, _ = _start_scan_job(client)
    jid = job["id"]
    msg = "Paket bahasa Jepang OCR (tesseract-ocr-jpn) belum terpasang. " + local_ocr.SETUP_HINT
    assert client.post(f"{DOCS}/{jid}/failed", headers=H, json={"run": 1, "message": msg, "fatal": True}).status_code == 200
    out = client.get(f"{API}/jobs/{jid}").json()
    assert out["status"] == "failed" and "tesseract-ocr-jpn" in out["error_message"]
    assert out["last_error_code"] == "ocr_unavailable"


def test_stale_worker_job_is_redispatched_with_new_run(client, worker, db):
    job, _ = _start_scan_job(client)
    row = db.get(ExtractionJob, uuid.UUID(job["id"]))
    meta = dict(row.meta)
    meta["ocr"] = {**meta["ocr"], "last_at": "2000-01-01T00:00:00+00:00"}
    row.meta = meta
    db.commit()
    client.post(f"{API}/jobs/{job['id']}/step")
    assert [c["json"]["run"] for c in worker.items] == [1, 2]
    # hasil dari run lama ditolak, sehingga dua worker tidak bisa menyimpan hasil ganda
    assert client.post(f"{DOCS}/{job['id']}/page", headers=H, json={"run": 1, "index": 0, "text": "x"}).status_code == 409


@real_ocr
def test_ai_worker_task_runs_tesseract_and_reports_pages_end_to_end(client, worker, tmp_path, monkeypatch, db):
    """Task Celery worker yang sebenarnya: ambil job, unduh file, OCR Tesseract jpn per halaman, kirim hasil ke
    backend lewat callback, file sementara dihapus. Klien HTTP worker diarahkan ke TestClient backend."""
    pytest.importorskip("celery")
    pytest.importorskip("psutil")
    from app.worker.remote import tasks
    from app.worker.remote.client import ManabiClient
    from app.worker.remote.settings import RemoteSettings
    from tests.test_transcription_remote import FakeRedis

    register(client)
    doc = _upload(client, name="10-7.pdf", data=_scan("pdf")).json()
    r = client.post(f"{API}/documents/{doc['id']}/jobs", json={"rights_confirmed": True, "use_ai": False})
    jid = r.json()["id"]
    assert worker.items[0]["json"] == {"job_id": jid, "run": 1}

    cfg = RemoteSettings(manabi_base_url="http://testserver", allow_insecure_http=True, worker_id="awan-test",
                         worker_api_token=SecretStr("a" * 40), manabi_callback_token=SecretStr(CB),
                         tmp_dir=str(tmp_path / "work"), ocr_engine="tesseract")
    (tmp_path / "work").mkdir()
    monkeypatch.setattr(tasks, "cfg", cfg)
    monkeypatch.setattr(tasks, "_client", ManabiClient(cfg, http=client))
    monkeypatch.setattr(tasks, "_redis", FakeRedis())
    queued = []
    monkeypatch.setattr(tasks.ocr_document, "apply_async", lambda args=None, **kw: queued.append(args[0]))
    assert tasks.enqueue_document(jid, 1) is True and tasks.enqueue_document(jid, 1) is False  # dedupe
    tasks.ocr_document(queued[0])

    out = client.get(f"{API}/jobs/{jid}").json()
    assert out["status"] == "awaiting_review", out
    assert out["units"][0]["ocr_engine"].startswith("tesseract-") and out["units"][0]["ocr_confidence"] > 0.6
    items = client.get(f"{API}/jobs/{jid}/candidates").json()["items"]
    assert len(items) == 3
    assert list((tmp_path / "work").iterdir()) == []  # file sementara dibersihkan
    # Retry task yang sama (mis. Celery mengirim ulang): ditolak sebagai basi, soal tidak bertambah
    tasks.ocr_document(queued[0])
    assert len(client.get(f"{API}/jobs/{jid}/candidates").json()["items"]) == 3
