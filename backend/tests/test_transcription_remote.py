"""Worker VPS pola push + callback: dispatch, endpoint internal, pemulihan, dan worker remote end-to-end.

Model Whisper/MiniLM asli tidak dipakai (butuh unduhan Hugging Face). Mesin ASR diganti versi palsu.
"""
import shutil
import subprocess
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from pydantic import SecretStr

from app.core.config import get_settings
from app.models import TranscriptionJob
from app.services import transcription_dispatch as dsp
from tests.conftest import register_admin as register
from tests.test_transcriptions import (  # noqa: F401
    FakeEmbedder,
    FakeEngine,
    _upload,
    local_storage,
)

CB = "c" * 64
API = "a" * 64
H = {"Authorization": f"Bearer {CB}"}
BASE = "/api/v1/internal/transcriptions"


class Calls:
    def __init__(self):
        self.items: list[dict] = []
        self.fail = False

    def __call__(self, url, json=None, headers=None, timeout=None):
        if self.fail:
            raise httpx.ConnectError("down")
        self.items.append({"url": url, "json": json, "headers": headers})
        return httpx.Response(202, json={"status": "queued"})


@pytest.fixture
def remote(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "ai_worker_url", "https://ai-worker.test")
    monkeypatch.setattr(s, "ai_worker_token", SecretStr(API))
    monkeypatch.setattr(s, "ai_worker_callback_token", SecretStr(CB))
    calls = Calls()
    monkeypatch.setattr(dsp.httpx, "post", calls)
    return calls


def _job(db, job_id) -> TranscriptionJob:
    db.expire_all()
    return db.get(TranscriptionJob, uuid.UUID(job_id))


def _new_job(client, **body):
    a = _upload(client)
    r = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"], **body})
    assert r.status_code == 202, r.text
    return r.json()


def _segments(n=6):
    return [{"sequence_number": i, "start_time": i * 5.0, "end_time": i * 5.0 + 4, "text": f"kalimat {i}",
             "confidence": 0.9, "language": "id"} for i in range(n)]


def _topics(n=6):
    return [{"sequence_number": 0, "title": "kalimat", "summary": "kalimat 0", "keywords": ["kalimat"],
             "start_time": 0.0, "end_time": n * 5.0 - 1, "boundary_score": None, "segment_indices": list(range(n))}]


def test_dispatch_sends_job_without_url_and_redispatches(client, local_storage, db, remote):
    register(client)
    job = _new_job(client, language="ja")
    assert len(remote.items) == 1
    sent = remote.items[0]
    assert sent["url"] == "https://ai-worker.test/v1/jobs"
    assert sent["headers"]["Authorization"] == f"Bearer {API}"
    assert sent["json"]["job_id"] == job["id"] and sent["json"]["attempt"] == 1 and sent["json"]["language"] == "ja"
    assert "url" not in str(sent["json"]).lower()  # worker tidak menerima lokasi file atau URL bertoken
    assert _job(db, job["id"]).dispatched_at is not None

    # worker mati saat job dibuat: job tetap antre, dicoba lagi setelah jeda
    remote.fail = True
    j2 = _new_job(client)
    row = _job(db, j2["id"])
    assert row.dispatched_at is None and row.dispatch_attempts == 1
    assert "belum bisa dihubungi" in row.stage_message
    remote.fail = False
    client.get(f"/api/v1/media/transcriptions/{j2['id']}")
    assert len(remote.items) == 1  # masih dalam jeda 60 dtk
    row.last_dispatch_at = datetime.now(UTC) - timedelta(minutes=5)
    db.commit()
    client.get(f"/api/v1/media/transcriptions/{j2['id']}")
    assert len(remote.items) == 2 and _job(db, j2["id"]).dispatched_at is not None


def test_no_dispatch_without_worker_config(client, local_storage, db, monkeypatch):
    calls = Calls()
    monkeypatch.setattr(dsp.httpx, "post", calls)
    register(client)
    job = _new_job(client)
    assert calls.items == [] and _job(db, job["id"]).dispatched_at is None
    # endpoint internal tidak ada bila token callback tidak diatur
    assert client.post(f"{BASE}/pending", json={"worker_id": "w1"}).status_code == 404


def test_internal_requires_callback_token(client, local_storage, remote):
    register(client)
    job = _new_job(client)
    assert client.post(f"{BASE}/pending", json={"worker_id": "w1"}).status_code == 401
    bad = {"Authorization": f"Bearer {API}"}  # token API worker tidak berlaku untuk callback
    assert client.post(f"{BASE}/pending", json={"worker_id": "w1"}, headers=bad).status_code == 401
    assert client.get(f"{BASE}/{job['id']}/locate", headers=bad).status_code == 401
    assert client.get(f"{BASE}/{job['id']}/locate", headers=H).status_code == 200


def test_progress_result_and_idempotency(client, local_storage, db, remote):
    register(client)
    job = _new_job(client)
    jid = job["id"]
    loc = client.get(f"{BASE}/{jid}/locate", headers=H).json()
    assert loc["storage_backend"] == "local" and loc["filename"].endswith(".mp3")
    assert client.get(f"{BASE}/{jid}/file", headers=H).status_code == 200

    p = {"attempt": 1, "worker_id": "awan-1", "status": "extracting", "progress": 3, "message": "Mengunduh"}
    assert client.post(f"{BASE}/{jid}/progress", json={**p, "attempt": 2}, headers=H).status_code == 409
    r = client.post(f"{BASE}/{jid}/progress", json=p, headers=H)
    assert r.status_code == 200 and r.json() == {"cancel": False}
    row = _job(db, jid)
    assert row.status == "extracting" and row.attempts == 1 and row.worker_id == "awan-1" and row.heartbeat_at
    # worker lain atau percobaan lama ditolak
    assert client.post(f"{BASE}/{jid}/progress", json={**p, "worker_id": "awan-2"}, headers=H).status_code == 409
    client.post(f"{BASE}/{jid}/progress", json={**p, "status": "transcribing", "progress": 40}, headers=H)

    bad = {"attempt": 1, "worker_id": "awan-1", "segments": _segments(),
           "topics": [{**_topics()[0], "segment_indices": [0, 99]}]}
    assert client.post(f"{BASE}/{jid}/result", json=bad, headers=H).status_code == 422
    body = {"attempt": 1, "worker_id": "awan-1", "segments": _segments(), "topics": _topics(),
            "meta": {"duration": 30.0}, "metrics": {"total_s": 12.0}}
    r = client.post(f"{BASE}/{jid}/result", json=body, headers=H)
    assert r.status_code == 200 and r.json()["status"] == "completed"
    out = client.get(f"/api/v1/media/transcriptions/{jid}").json()
    assert out["status"] == "completed" and out["progress"] == 100 and out["metrics"]["total_s"] == 12.0
    res = client.get(f"/api/v1/media/transcriptions/{jid}/result").json()
    assert [s["text"] for s in res["segments"]] == [f"kalimat {i}" for i in range(6)]
    assert res["processing_metadata"]["worker_id"] == "awan-1"
    assert len(client.get(f"/api/v1/media/transcriptions/{jid}/topics").json()["topics"]) == 1
    # callback ganda (mis. retry jaringan) tidak menyimpan ulang
    assert client.post(f"{BASE}/{jid}/result", json=body, headers=H).json()["status"] == "duplicate"
    # progress terlambat setelah selesai meminta worker berhenti
    assert client.post(f"{BASE}/{jid}/progress", json=p, headers=H).json() == {"cancel": True}
    assert client.get(f"{BASE}/{jid}/locate", headers=H).status_code == 409


def test_cancel_reaches_worker_through_progress_reply(client, local_storage, db, remote):
    register(client)
    jid = _new_job(client)["id"]
    p = {"attempt": 1, "worker_id": "awan-1", "status": "extracting", "progress": 3}
    client.post(f"{BASE}/{jid}/progress", json=p, headers=H)
    client.post(f"/api/v1/media/transcriptions/{jid}/cancel")
    assert client.post(f"{BASE}/{jid}/progress", json={**p, "progress": 30}, headers=H).json() == {"cancel": True}
    r = client.post(f"{BASE}/{jid}/failed", json={"attempt": 1, "worker_id": "awan-1", "code": "CANCELLED"},
                    headers=H)
    assert r.json()["status"] == "cancelled"
    assert client.get(f"/api/v1/media/transcriptions/{jid}").json()["status"] == "cancelled"

    # job dibatalkan saat masih antre di worker: laporan pertama langsung dijawab batal
    j2 = _new_job(client)["id"]
    client.post(f"/api/v1/media/transcriptions/{j2}/cancel")
    assert client.post(f"{BASE}/{j2}/progress", json=p, headers=H).json() == {"cancel": True}


def test_failure_codes_backoff_and_pending(client, local_storage, db, remote):
    register(client)
    jid = _new_job(client)["id"]
    p = {"attempt": 1, "worker_id": "awan-1", "status": "extracting", "progress": 3}
    client.post(f"{BASE}/{jid}/progress", json=p, headers=H)
    r = client.post(f"{BASE}/{jid}/failed", json={"attempt": 1, "worker_id": "awan-1", "code": "DOWNLOAD_FAILED",
                                                   "retryable": True}, headers=H)
    assert r.json()["status"] == "queued"
    row = _job(db, jid)
    assert row.dispatched_at is None and row.available_at > datetime.now(UTC)
    assert row.error_message == "Worker gagal mengunduh file sumber"  # pesan tetap, tanpa URL
    # kode error di luar daftar ditolak
    assert client.post(f"{BASE}/{jid}/failed", json={"attempt": 1, "worker_id": "awan-1", "code": "x"},
                       headers=H).status_code == 422

    pend = client.post(f"{BASE}/pending", json={"worker_id": "awan-1"}, headers=H).json()
    assert pend["jobs"] == [] and 0 < pend["retry_after_seconds"] <= 61
    row.available_at = datetime.now(UTC) - timedelta(seconds=1)
    db.commit()
    pend = client.post(f"{BASE}/pending", json={"worker_id": "awan-1"}, headers=H).json()
    assert [j["job_id"] for j in pend["jobs"]] == [jid] and pend["jobs"][0]["attempt"] == 2
    assert _job(db, jid).dispatched_at is not None

    # percobaan 2 gagal permanen
    client.post(f"{BASE}/{jid}/progress", json={**p, "attempt": 2}, headers=H)
    r = client.post(f"{BASE}/{jid}/failed", json={"attempt": 2, "worker_id": "awan-1", "code": "MEDIA_INVALID"},
                    headers=H)
    assert r.json()["status"] == "failed"
    out = client.get(f"/api/v1/media/transcriptions/{jid}").json()
    assert out["status"] == "failed" and "rusak" in out["error_message"]
    # retry manual memberi run baru (kunci deduplikasi worker berubah)
    before = remote.items[-1]["json"]["run"] if remote.items else ""
    client.post(f"/api/v1/media/transcriptions/{jid}/retry")
    assert remote.items[-1]["json"]["job_id"] == jid and remote.items[-1]["json"]["run"] != before


def test_pending_requeues_orphan_and_stale_jobs(client, local_storage, db, remote):
    register(client)
    j1 = _new_job(client)["id"]
    p = {"attempt": 1, "worker_id": "awan-1", "status": "transcribing", "progress": 30}
    client.post(f"{BASE}/{j1}/progress", json=p, headers=H)
    # worker restart: job tercatat miliknya tetapi tidak sedang berjalan -> dikirim ulang
    pend = client.post(f"{BASE}/pending", json={"worker_id": "awan-1", "running": []}, headers=H).json()
    assert [j["job_id"] for j in pend["jobs"]] == [j1] and pend["jobs"][0]["attempt"] == 2
    # masih berjalan menurut worker -> tidak disentuh
    client.post(f"{BASE}/{j1}/progress", json={**p, "attempt": 2}, headers=H)
    pend = client.post(f"{BASE}/pending", json={"worker_id": "awan-1", "running": [j1]}, headers=H).json()
    assert pend["jobs"] == [] and _job(db, j1).status == "transcribing"
    # tanpa progress lebih dari 15 menit -> dipulihkan saat UI menanyakan status
    row = _job(db, j1)
    row.heartbeat_at = datetime.now(UTC) - timedelta(minutes=20)
    db.commit()
    out = client.get(f"/api/v1/media/transcriptions/{j1}").json()
    assert out["status"] == "queued" and out["attempts"] == 2


# ---------------------------------------------------------------------------- worker remote

class FakeRedis:
    def __init__(self):
        self.kv, self.sets = {}, {}

    def set(self, k, v, nx=False, ex=None):
        if nx and k in self.kv:
            return False
        self.kv[k] = v
        return True

    def sadd(self, k, v):
        self.sets.setdefault(k, set()).add(v.encode())

    def srem(self, k, v):
        self.sets.get(k, set()).discard(v.encode())

    def smembers(self, k):
        return set(self.sets.get(k, set()))

    def delete(self, k):
        self.sets.pop(k, None)

    def ping(self):
        return True


@pytest.fixture
def worker_env(client, remote, tmp_path, monkeypatch):
    pytest.importorskip("celery")
    pytest.importorskip("psutil")
    pytest.importorskip("faster_whisper")
    from app.worker.core import ModelPool
    from app.worker.remote import tasks
    from app.worker.remote.client import ManabiClient
    from app.worker.remote.settings import RemoteSettings
    cfg = RemoteSettings(manabi_base_url="http://testserver", allow_insecure_http=True, worker_id="awan-test",
                         worker_api_token=SecretStr(API), manabi_callback_token=SecretStr(CB),
                         tmp_dir=str(tmp_path / "work"), chunk_seconds=600, topic_min_seconds=1,
                         language_window_seconds=5, progress_interval_seconds=0)
    api = ManabiClient(cfg, http=client)

    def download(job_id, dst):  # pengganti route Next.js /api/worker-media (mode storage lokal)
        r = client.get(f"{BASE}/{job_id}/file", headers=H)
        if r.status_code == 409:
            from app.worker.remote.client import StaleJob
            raise StaleJob("media")
        dst.write_bytes(r.content)
        return dst

    monkeypatch.setattr(api, "download", download)
    pool = ModelPool(cfg)
    pool.engines["small"] = FakeEngine()
    pool.embedder = FakeEmbedder()
    fake = FakeRedis()
    queued: list = []
    monkeypatch.setattr(tasks, "cfg", cfg)
    monkeypatch.setattr(tasks, "_client", api)
    monkeypatch.setattr(tasks, "_models", pool)
    monkeypatch.setattr(tasks, "_redis", fake)
    monkeypatch.setattr(tasks.process_job, "apply_async", lambda args=None, **kw: queued.append(args[0]))
    monkeypatch.setattr(tasks.pull_pending, "apply_async", lambda *a, **kw: None)
    return tasks, queued, cfg


@pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("espeak-ng"), reason="butuh ffmpeg + espeak-ng")
def test_remote_worker_end_to_end(client, local_storage, db, worker_env, tmp_path):
    tasks, queued, _cfg = worker_env
    wav, mp3 = tmp_path / "a.wav", tmp_path / "a.mp3"
    subprocess.run(["espeak-ng", "-v", "id", "-w", str(wav),
                    "Hari ini kita belajar partikel wa dan ga. Partikel wa menandai topik kalimat."], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "libmp3lame", str(mp3)], check=True)
    register(client)
    a = _upload(client, "kuliah.mp3", mp3.read_bytes())
    job = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"], "language": "id"}).json()

    # MANABI -> API worker: diterima sekali, kiriman ganda diabaikan
    sent = dsp.payload_of(_job(db, job["id"]))
    assert tasks.enqueue(sent) is True and tasks.enqueue(sent) is False
    assert len(queued) == 1
    tasks.process_job(queued[0])

    out = client.get(f"/api/v1/media/transcriptions/{job['id']}").json()
    assert out["status"] == "completed", out
    assert out["metrics"]["peak_rss_mb"] > 0 and "download_s" in out["metrics"]
    res = client.get(f"/api/v1/media/transcriptions/{job['id']}/result").json()
    assert res["segments"] and res["processing_metadata"]["worker_id"] == "awan-test"
    assert res["processing_metadata"]["audio"]["sample_rate"] == 16000
    assert not list((tmp_path / "work").iterdir())  # file sementara dibersihkan
    assert not tasks._redis.smembers(tasks.RUNNING_KEY)


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="butuh ffmpeg")
def test_remote_worker_bad_file_and_cancel(client, local_storage, db, worker_env):
    tasks, _queued, _cfg = worker_env
    register(client)
    a = _upload(client)  # MP3 palsu
    job = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"]}).json()
    tasks.process_job(dsp.payload_of(_job(db, job["id"])))
    out = client.get(f"/api/v1/media/transcriptions/{job['id']}").json()
    assert out["status"] == "failed" and out["error_message"] == "File rusak atau tidak berisi audio yang bisa dibaca"

    # dibatalkan sebelum worker mulai: worker berhenti tanpa memproses
    client.post(f"/api/v1/media/transcriptions/{job['id']}/retry")
    payload = dsp.payload_of(_job(db, job["id"]))
    client.post(f"/api/v1/media/transcriptions/{job['id']}/cancel")
    tasks.process_job(payload)
    assert client.get(f"/api/v1/media/transcriptions/{job['id']}").json()["status"] == "cancelled"


def test_download_redirect_rules(monkeypatch):
    from app.worker.remote import client as wc
    from app.worker.remote.settings import RemoteSettings
    cfg = RemoteSettings(manabi_base_url="https://manabi.nexstudio.id", worker_api_token=SecretStr(API),
                         manabi_callback_token=SecretStr(CB))
    c = wc.ManabiClient(cfg, http=httpx.Client())
    monkeypatch.setattr(wc, "_public_host", lambda h: True)
    assert c._check_redirect("https://manabi.nexstudio.id/api/v1/x") is True  # token hanya ke MANABI
    assert c._check_redirect("https://abc.private.blob.vercel-storage.com/media/x.mp3?sig=1") is False
    # object storage S3 VPS Awan: host harus sama persis
    assert c._check_redirect("https://files.manabi.nexstudio.id/manabi-files/media/u/a.mp3?X-Amz-Signature=1") is False
    for bad in ("http://abc.private.blob.vercel-storage.com/x", "https://evil.example.com/x",
                "https://blob.vercel-storage.com.evil.com/x", "http://files.manabi.nexstudio.id/x",
                "https://evilfiles.manabi.nexstudio.id/x", "https://files.manabi.nexstudio.id.evil.com/x"):
        with pytest.raises(wc.DownloadError):
            c._check_redirect(bad)
    monkeypatch.setattr(wc, "_public_host", lambda h: False)
    with pytest.raises(wc.DownloadError):
        c._check_redirect("https://abc.private.blob.vercel-storage.com/x")


def test_proxy_secret_only_sent_to_manabi():
    from app.worker.remote import client as wc
    from app.worker.remote.settings import RemoteSettings
    base = dict(manabi_base_url="https://manabi.nexstudio.id", worker_api_token=SecretStr(API),
                manabi_callback_token=SecretStr(CB))
    assert "x-proxy-secret" not in wc.ManabiClient(RemoteSettings(**base), http=httpx.Client())._auth()
    cfg = RemoteSettings(**base, manabi_proxy_secret=SecretStr("p" * 40))
    cfg.assert_ready()
    assert wc.ManabiClient(cfg, http=httpx.Client())._auth()["x-proxy-secret"] == "p" * 40
    with pytest.raises(RuntimeError):
        RemoteSettings(**base, manabi_proxy_secret=SecretStr("short")).assert_ready()


def test_worker_settings_guard():
    from app.worker.remote.settings import RemoteSettings
    with pytest.raises(RuntimeError):
        RemoteSettings(worker_api_token=SecretStr("pendek"), manabi_callback_token=SecretStr(CB)).assert_ready()
    with pytest.raises(RuntimeError):
        RemoteSettings(worker_api_token=SecretStr(CB), manabi_callback_token=SecretStr(CB)).assert_ready()
    RemoteSettings(worker_api_token=SecretStr(API), manabi_callback_token=SecretStr(CB)).assert_ready()
