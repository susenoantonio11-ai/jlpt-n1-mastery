"""AI Transcription & Topic Segmentation: API, antrean, otorisasi, edit, gabung/pisah topik, ekspor, worker.

Model Whisper dan Sentence Transformers TIDAK dipakai di sini (butuh unduhan dari Hugging Face). Mesin ASR
dan embedder diganti versi palsu yang deterministik. FFmpeg dan Silero VAD (ONNX bawaan faster-whisper)
dipakai sungguhan bila terpasang.
"""
import io
import re
import shutil
import subprocess
import uuid

import numpy as np
import pytest

from app.core.config import get_settings
from app.services import storage as storage_mod
from app.services import transcript_export as ex
from tests.conftest import register_admin as register

MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 2000
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100


@pytest.fixture
def local_storage(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "storage_backend", "local")
    monkeypatch.setattr(s, "storage_local_dir", str(tmp_path / "storage"))
    storage_mod._cache.clear()
    yield tmp_path
    storage_mod._cache.clear()


def _upload(client, name="kuliah.mp3", data=MP3):
    r = client.post("/api/v1/media/assets/upload", files={"file": (name, data)})
    assert r.status_code == 201, r.text
    return r.json()


def _fake_result(db, job_id, n=30):
    """Simulasikan worker: segmen 2 topik + segmentasi nyata dengan embedding sintetis."""
    from app.models import TranscriptionJob
    from app.services.topic_segmentation import SegmentationConfig, segment_topics
    from app.worker.jobs import save_result
    texts = ([f"Partikel wa menandai topik kalimat contoh {i}." for i in range(n // 2)]
             + [f"今日は天気の言葉を勉強します。雨と雪 {i}" for i in range(n - n // 2)])
    segs = [{"sequence_number": i, "start_time": i * 10.0, "end_time": i * 10.0 + 8, "text": t,
             "confidence": 0.9, "language": "id" if i < n // 2 else "ja"} for i, t in enumerate(texts)]
    rng = np.random.default_rng(1)
    c = rng.normal(size=(2, 16))
    emb = np.vstack([c[0] + 0.1 * rng.normal(size=(n // 2, 16)), c[1] + 0.1 * rng.normal(size=(n - n // 2, 16))])
    topics = segment_topics(segs, emb, SegmentationConfig(min_topic_seconds=60))
    job = db.get(TranscriptionJob, uuid.UUID(job_id))
    save_result(db, job, segs, topics, {"duration": n * 10.0}, {"total_s": 1.0})
    return segs, topics


def test_create_job_idempotent_and_authorized(client, local_storage):
    register(client)
    a = _upload(client)
    r = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"], "language": "ja", "model": "small"})
    assert r.status_code == 202, r.text
    job = r.json()
    assert job["status"] == "queued" and job["progress"] == 0 and job["queue_position"] == 1
    again = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"]})
    assert again.status_code == 200 and again.json()["id"] == job["id"]  # tidak ada job ganda
    assert client.get(f"/api/v1/media/transcriptions?media_id={a['id']}").json()[0]["id"] == job["id"]
    # bahasa/model di luar pilihan ditolak
    assert client.post("/api/v1/media/transcriptions", json={"media_id": a["id"], "language": "en"}).status_code == 422
    assert client.post("/api/v1/media/transcriptions", json={"media_id": a["id"], "model": "large"}).status_code == 422
    # gambar tidak bisa ditranskripsi
    img = _upload(client, "fig.png", PNG)
    assert client.post("/api/v1/media/transcriptions", json={"media_id": img["id"]}).status_code == 422
    # user lain tidak bisa melihat atau membuat job untuk media ini
    client.cookies.clear()
    register(client, email="other@example.com")
    assert client.get(f"/api/v1/media/transcriptions/{job['id']}").status_code == 404
    assert client.post("/api/v1/media/transcriptions", json={"media_id": a["id"]}).status_code == 404
    assert client.post(f"/api/v1/media/transcriptions/{job['id']}/cancel").status_code == 404


def test_cancel_and_retry(client, local_storage):
    register(client)
    a = _upload(client)
    job = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"]}).json()
    assert client.post(f"/api/v1/media/transcriptions/{job['id']}/retry").status_code == 409
    c = client.post(f"/api/v1/media/transcriptions/{job['id']}/cancel")
    assert c.json()["status"] == "cancelled"
    assert client.post(f"/api/v1/media/transcriptions/{job['id']}/cancel").status_code == 409
    r = client.post(f"/api/v1/media/transcriptions/{job['id']}/retry")
    assert r.status_code == 200 and r.json()["status"] == "queued"
    assert client.get(f"/api/v1/media/transcriptions/{job['id']}/result").status_code == 404


def test_worker_claim_skip_locked_and_failure_backoff(client, local_storage, db):
    from app.models import TranscriptionJob
    from app.worker.jobs import claim_next, mark_failed, recover_stale
    register(client)
    a = _upload(client)
    job = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"], "model": "medium"}).json()
    assert claim_next(db, "w-small-only", ["small"]) is None  # model tidak dilayani worker ini
    j = claim_next(db, "w1", ["small", "medium"])
    assert j is not None and str(j.id) == job["id"] and j.status == "extracting" and j.attempts == 1
    assert claim_next(db, "w2", ["small", "medium"]) is None
    st = mark_failed(db, j.id, "Gagal mengunduh", retryable=True, metrics={})
    assert st == "queued"
    db.refresh(j)
    assert j.available_at > j.created_at and claim_next(db, "w1", ["medium"]) is None  # backoff berjalan
    # heartbeat lama -> job dipulihkan
    from datetime import UTC, datetime
    db.query(TranscriptionJob).update({"status": "transcribing", "heartbeat_at": datetime(2026, 1, 1, tzinfo=UTC),
                                       "attempts": 3})
    db.commit()
    assert recover_stale(db, stale_seconds=1) == 1
    db.refresh(j)
    assert j.status == "failed" and "berhenti" in j.error_message
    assert client.get(f"/api/v1/media/transcriptions/{job['id']}").json()["status"] == "failed"


def test_result_edit_merge_split_export_and_cascade(client, local_storage, db):
    register(client)
    a = _upload(client)
    job = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"]}).json()
    jid = job["id"]
    segs, topics = _fake_result(db, jid)
    assert len(topics) == 2
    j = client.get(f"/api/v1/media/transcriptions/{jid}").json()
    assert j["status"] == "completed" and j["progress"] == 100 and j["detected_language"] == "mixed"
    res = client.get(f"/api/v1/media/transcriptions/{jid}/result").json()
    assert len(res["segments"]) == 30
    times = [(s["start_time"], s["end_time"]) for s in res["segments"]]
    assert times == sorted(times) and all(e >= s for s, e in times)
    assert all(s["topic_id"] for s in res["segments"])

    # edit segmen: teks asli model disimpan, full_text ikut berubah
    sid = res["segments"][0]["id"]
    p = client.patch(f"/api/v1/media/transcriptions/{jid}/segments/{sid}", json={"text": "Teks yang diperbaiki"})
    assert p.status_code == 200 and p.json()["original_text"].startswith("Partikel")
    assert "Teks yang diperbaiki" in client.get(f"/api/v1/media/transcriptions/{jid}/result").json()["full_text"]
    assert client.patch(f"/api/v1/media/transcriptions/{jid}/segments/{sid}", json={"text": "  "}).status_code == 422

    # verifikasi manusia: transkrip jadi skrip audio, lalu edit membatalkan tanda verifikasi
    res = client.get(f"/api/v1/media/transcriptions/{jid}/result").json()
    assert res["verified"] is False and res["edited_segments"] == 1
    v = client.post(f"/api/v1/media/transcriptions/{jid}/verify", json={"verified": True})
    assert v.status_code == 200, v.text
    assert v.json()["verified"] and v.json()["copied_to_media"] is True
    m = client.get(f"/api/v1/media/assets/{a['id']}").json()
    assert m["transcript_origin"] == "verified" and m["transcript_ja"].startswith("Teks yang diperbaiki")
    assert len(m["transcript_segments"]) == 30
    client.patch(f"/api/v1/media/transcriptions/{jid}/segments/{sid}", json={"text": "Teks yang diperbaiki lagi"})
    assert client.get(f"/api/v1/media/transcriptions/{jid}/result").json()["verified"] is False
    # skrip yang ditulis admin sendiri tidak ditimpa
    client.patch(f"/api/v1/media/assets/{a['id']}", json={"transcript_ja": "skrip tulisan admin"})
    v = client.post(f"/api/v1/media/transcriptions/{jid}/verify", json={"verified": True}).json()
    assert v["verified"] and v["copied_to_media"] is False
    assert client.get(f"/api/v1/media/assets/{a['id']}").json()["transcript_ja"] == "skrip tulisan admin"
    assert client.post(f"/api/v1/media/transcriptions/{jid}/verify", json={"verified": False}).json()["verified"] is False

    tps = client.get(f"/api/v1/media/transcriptions/{jid}/topics").json()["topics"]
    t0, t1 = tps
    assert t0["sequence_number"] == 0 and t0["end_time"] <= t1["start_time"]
    pt = client.patch(f"/api/v1/media/transcriptions/{jid}/topics/{t0['id']}", json={"title": "Partikel wa"})
    assert pt.json()["title"] == "Partikel wa" and pt.json()["title_edited"]

    # pisah topik kedua di segmen ke-5, lalu gabungkan lagi
    split_at = t1["segment_ids"][5]
    sp = client.post(f"/api/v1/media/transcriptions/{jid}/topics/{t1['id']}/split", json={"segment_id": split_at})
    assert sp.status_code == 200, sp.text
    after = sp.json()["topics"]
    assert [t["sequence_number"] for t in after] == [0, 1, 2]
    assert after[2]["segment_ids"][0] == split_at and after[2]["start_time"] == 200.0
    assert sum(len(t["segment_ids"]) for t in after) == 30
    bad = client.post(f"/api/v1/media/transcriptions/{jid}/topics/merge", json={"topic_ids": [after[0]["id"], after[2]["id"]]})
    assert bad.status_code == 422
    mg = client.post(f"/api/v1/media/transcriptions/{jid}/topics/merge", json={"topic_ids": [after[1]["id"], after[2]["id"]]})
    merged = mg.json()["topics"]
    assert len(merged) == 2 and len(merged[1]["segment_ids"]) == 15 and merged[0]["title"] == "Partikel wa"

    # ekspor
    srt = client.get(f"/api/v1/media/transcriptions/{jid}/export?format=srt")
    assert srt.status_code == 200 and "attachment" in srt.headers["content-disposition"]
    blocks = srt.text.strip().split("\n\n")
    assert len(blocks) == 30
    assert re.fullmatch(r"1\n00:00:00,000 --> 00:00:08,000\nTeks yang diperbaiki lagi", blocks[0])
    vtt = client.get(f"/api/v1/media/transcriptions/{jid}/export?format=vtt").text
    assert vtt.startswith("WEBVTT\n\n00:00:00.000 --> 00:00:08.000\n")
    txt = client.get(f"/api/v1/media/transcriptions/{jid}/export?format=txt").text
    assert "== Topik 1: Partikel wa" in txt and "[00:00:10]" in txt
    docx = client.get(f"/api/v1/media/transcriptions/{jid}/export?format=docx")
    from docx import Document
    d = Document(io.BytesIO(docx.content))
    assert any("Partikel wa" in p.text for p in d.paragraphs)
    assert client.get(f"/api/v1/media/transcriptions/{jid}/export?format=pdf").status_code == 422

    # hapus media -> job, transkrip, segmen, topik ikut terhapus (tidak ada data yatim)
    assert client.delete(f"/api/v1/media/assets/{a['id']}").status_code == 204
    from app.models import TopicSegment, Transcript, TranscriptionJob, TranscriptSegment, TranscriptTopic
    for m in (TranscriptionJob, Transcript, TranscriptSegment, TranscriptTopic, TopicSegment):
        assert db.query(m).count() == 0


def test_export_cue_times_valid():
    segs = [ex.ExportSegment(0, 0, "a"), ex.ExportSegment(0.1, 2, "b <i> & c --> d"), ex.ExportSegment(1.5, 3, "e")]
    times = ex.cue_times(segs)
    for (a, b), nxt in zip(times, [*times[1:], (99, 99)], strict=True):
        assert b > a and b <= max(nxt[0], a + 0.2) + 1e-9
    assert all(times[i][0] >= times[i - 1][1] - 1e-9 for i in range(1, len(times)))
    vtt = ex.to_vtt(segs)
    assert "&lt;i&gt; &amp; c → d" in vtt and "-->" not in vtt.split("\n")[6]
    assert ex.to_srt(segs).startswith("1\n00:00:00,000 --> 00:00:00,100\na\n")


# ---------------------------------------------------------------- worker (ASR palsu)

def test_plan_chunks_never_cuts_inside_speech():
    from app.worker.audio import plan_chunks
    rng = np.random.default_rng(3)
    t, regions = 0.0, []
    for _ in range(400):
        t += rng.uniform(0.3, 4.0)
        d = rng.uniform(1.0, 25.0)
        regions.append((t, t + d))
        t += d
    chunks = plan_chunks(regions, t + 2, target=600, hard_max=900)
    assert sum(len(c.regions) for c in chunks) == len(regions)
    for a, b in zip(chunks, chunks[1:], strict=False):
        assert a.end == b.start  # tanpa celah dan tanpa overlap
    for c in chunks:
        assert c.end - c.start <= 900 + 25
        for s, e in c.regions:
            assert c.start <= s and e <= c.end  # ucapan utuh di dalam satu chunk
    # ucapan tanpa jeda lebih dari hard_max dipotong di titik sunyi
    long = plan_chunks([(0, 2000)], 2000, target=600, hard_max=900, quiet=lambda a, b: a + 10)
    assert long[-1].end == 2000
    assert all(c.end - c.start <= 900 for c in long)


def test_pick_language_maps_malay_to_indonesian():
    from app.worker.asr import pick_language
    g = pick_language([("ms", 0.55), ("id", 0.3), ("ja", 0.05)])
    assert g.language == "id" and g.probability == pytest.approx(0.85)
    assert pick_language({"ja": 0.9, "id": 0.05}).language == "ja"
    assert pick_language({"en": 0.95, "id": 0.02, "ja": 0.01}).language == "en"


def test_clean_segments_removes_boundary_duplicates():
    from app.worker.pipeline import clean_segments
    segs = [{"start_time": 0, "end_time": 5, "text": "Halo semua."},
            {"start_time": 4.5, "end_time": 9, "text": "Kita mulai."},
            {"start_time": 8.8, "end_time": 9.5, "text": "Kita mulai"},  # duplikat persis di batas
            {"start_time": 12, "end_time": 13, "text": "  "},
            {"start_time": 20, "end_time": 22, "text": "Kita mulai."}]  # pengulangan sah, jauh
    out = clean_segments(segs)
    assert [s["text"] for s in out] == ["Halo semua.", "Kita mulai.", "Kita mulai."]
    assert out[0]["end_time"] <= out[1]["start_time"]
    assert [s["sequence_number"] for s in out] == [0, 1, 2]


class FakeEngine:
    """Mengembalikan satu segmen per potongan audio, bahasa bergantian per jendela deteksi."""

    def __init__(self):
        self.calls = 0
        self.lang_calls = 0

    def detect_language(self, audio):
        from app.worker.asr import LanguageGuess
        self.lang_calls += 1
        lang = "id" if self.lang_calls == 1 else "ja"
        return LanguageGuess(lang, 0.9, {"id": 0.9 if lang == "id" else 0.1, "ja": 0.9 if lang == "ja" else 0.1})

    def transcribe(self, audio, language, should_stop=None):
        from app.worker.asr import RawSegment
        self.calls += 1
        dur = len(audio) / 16000
        text = "Partikel wa menandai topik." if language == "id" else "雨と雪の言葉を覚えましょう。"
        yield RawSegment(0.0, max(0.1, dur - 0.05), text, 0.8, -0.2, 0.01)


class FakeEmbedder:
    def encode(self, texts):
        return np.array([[1.0, 0.0] if re.search(r"[A-Za-z]", t) else [0.0, 1.0] for t in texts])


@pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("espeak-ng"), reason="butuh ffmpeg + espeak-ng")
def test_worker_processes_real_audio_with_fake_asr(client, local_storage, db, tmp_path, monkeypatch):
    pytest.importorskip("faster_whisper")
    pytest.importorskip("psutil")
    from app.worker.config import WorkerSettings
    from app.worker.runner import Worker
    a_wav, b_wav, mix = tmp_path / "a.wav", tmp_path / "b.wav", tmp_path / "mix.mp3"
    subprocess.run(["espeak-ng", "-v", "id", "-w", str(a_wav),
                    "Hari ini kita belajar partikel wa dan ga. Partikel wa menandai topik kalimat."], check=True)
    subprocess.run(["espeak-ng", "-v", "ja", "-w", str(b_wav), "今日は天気の言葉を勉強します。"], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(a_wav), "-f", "lavfi", "-t", "4", "-i",
                    "anullsrc=r=22050:cl=mono", "-i", str(b_wav), "-filter_complex",
                    "[0:a][1:a][2:a]concat=n=3:v=0:a=1", "-c:a", "libmp3lame", str(mix)], check=True)
    register(client)
    a = _upload(client, "campuran.mp3", mix.read_bytes())
    job = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"], "language": "auto"}).json()

    cfg = WorkerSettings(tmp_dir=str(tmp_path / "work"), chunk_seconds=600, topic_min_seconds=1,
                         language_window_seconds=5)
    w = Worker(cfg)
    w.engines["small"] = FakeEngine()
    w.embedder = FakeEmbedder()
    from app.worker.jobs import claim_next
    claimed = claim_next(db, "test", ["small"])
    assert str(claimed.id) == job["id"]
    w.process(claimed.id)

    j = client.get(f"/api/v1/media/transcriptions/{job['id']}").json()
    assert j["status"] == "completed", j
    assert j["metrics"]["peak_rss_mb"] > 0 and "transcribe_s" in j["metrics"]
    res = client.get(f"/api/v1/media/transcriptions/{job['id']}/result").json()
    langs = [s["language"] for s in res["segments"]]
    assert "id" in langs and "ja" in langs and res["language"] in ("mixed", "id", "ja")
    meta = res["processing_metadata"]
    assert meta["audio"]["sample_rate"] == 16000 and meta["speech_seconds"] > 3
    assert meta["language_windows"]
    assert not list((tmp_path / "work").iterdir())  # file sementara dibersihkan


def test_worker_cancel_and_bad_file(client, local_storage, db, tmp_path):
    pytest.importorskip("faster_whisper")
    pytest.importorskip("psutil")
    if not shutil.which("ffmpeg"):
        pytest.skip("butuh ffmpeg")
    from app.worker.config import WorkerSettings
    from app.worker.jobs import claim_next
    from app.worker.runner import Worker
    register(client)
    a = _upload(client)  # MP3 palsu: header saja, tidak bisa didekode
    job = client.post("/api/v1/media/transcriptions", json={"media_id": a["id"]}).json()
    w = Worker(WorkerSettings(tmp_dir=str(tmp_path / "work")))
    w.engines["small"] = FakeEngine()
    claimed = claim_next(db, "test", ["small"])
    w.process(claimed.id)
    j = client.get(f"/api/v1/media/transcriptions/{job['id']}").json()
    assert j["status"] == "failed" and j["error_message"]
    # retry manual -> antre lagi, lalu batal saat berjalan
    client.post(f"/api/v1/media/transcriptions/{job['id']}/retry")
    claimed = claim_next(db, "test", ["small"])
    client.post(f"/api/v1/media/transcriptions/{job['id']}/cancel")
    w.process(claimed.id)
    assert client.get(f"/api/v1/media/transcriptions/{job['id']}").json()["status"] == "cancelled"
