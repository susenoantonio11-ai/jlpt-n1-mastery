"""Folder bersama (dokumen + soal + media), ekstraksi gambar soal choukai, transkrip audio AI (mock),
serta Kanji Library dan Kosakata Library."""
import io

import pytest
from PIL import Image

from app.ai.providers import get_provider
from app.core.config import get_settings
from app.services import storage as storage_mod
from tests.conftest import register_admin as register
from tests.test_imports import SAMPLE

API = "/api/v1/imports"
MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 2000


@pytest.fixture
def env(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "ai_provider", "mock")
    monkeypatch.setattr(s, "storage_backend", "local")
    monkeypatch.setattr(s, "storage_local_dir", str(tmp_path / "storage"))
    storage_mod._cache.clear()
    get_provider.cache_clear()
    yield s
    storage_mod._cache.clear()
    get_provider.cache_clear()


def _png() -> bytes:
    img = Image.new("RGB", (800, 1000), "white")
    for x in range(100, 700):
        for y in range(150, 160):
            img.putpixel((x, y), (0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def _run(client, doc_id, **kw):
    body = {"rights_confirmed": True, "use_ai": True, "ai_consent": True, **kw}
    r = client.post(f"{API}/documents/{doc_id}/jobs", json=body)
    assert r.status_code == 201, r.text
    job = r.json()
    for _ in range(10):
        if job["status"] not in ("queued", "extracting", "detecting", "structuring"):
            break
        job = client.post(f"{API}/jobs/{job['id']}/step").json()
    return job


def _folder(client, name="N1 Juli 2023"):
    r = client.post("/api/v1/media/folders", json={"name": name})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_document_in_folder_and_questions_follow(client, env):
    register(client)
    fid = _folder(client)
    doc = client.post(f"{API}/documents", files={"file": ("latihan.txt", SAMPLE.encode(), "text/plain")},
                      data={"folder_id": fid})
    assert doc.status_code == 201, doc.text
    doc = doc.json()
    assert doc["folder_id"] == fid and doc["folder_name"] == "N1 Juli 2023"
    assert [d["id"] for d in client.get(f"{API}/documents?folder_id={fid}").json()] == [doc["id"]]

    job = _run(client, doc["id"])
    items = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    out = client.post(f"{API}/candidates/approve", json={"ids": [items[0]["id"]]}).json()
    qid = out["question_ids"][0]
    q = client.get(f"/api/v1/questions/{qid}").json()
    assert q["folder"]["id"] == fid

    listed = client.get(f"/api/v1/questions?folder_id={fid}").json()
    assert listed["total"] == 1 and listed["items"][0]["folder"]["name"] == "N1 Juli 2023"
    facets = client.get("/api/v1/questions/facets").json()
    assert facets["folders"][0]["question_count"] == 1

    br = client.get(f"/api/v1/media/browse?folder_id={fid}").json()
    assert br["question_count"] == 1 and br["documents"][0]["question_count"] == 1
    root = client.get("/api/v1/media/browse").json()
    assert root["folders"][0]["document_count"] == 1 and root["folders"][0]["question_count"] == 1
    # folder berisi dokumen/soal tidak bisa dihapus
    assert client.delete(f"/api/v1/media/folders/{fid}").status_code == 409

    # pindahkan dokumen beserta soalnya
    fid2 = _folder(client, "Arsip")
    sub = client.post("/api/v1/media/folders", json={"name": "Mondai 1", "parent_id": fid2}).json()
    opts = client.get("/api/v1/media/folders").json()
    assert any(o["id"] == sub["id"] and o["path"] == "Arsip / Mondai 1" for o in opts)
    r = client.patch(f"{API}/documents/{doc['id']}", json={"folder_id": fid2, "move_questions": True})
    assert r.status_code == 200, r.text
    assert client.get(f"/api/v1/questions/{qid}").json()["folder"]["id"] == fid2
    assert client.delete(f"/api/v1/media/folders/{fid}").status_code == 204

    # folder diatur manual lewat form soal, dan folder milik user lain ditolak
    body = {"category": "grammar", "stem_ja": "テスト（　）です。", "options": [{"text_ja": "a"}, {"text_ja": "b"}],
            "folder_id": fid2}
    q2 = client.post("/api/v1/questions", json=body).json()
    assert q2["folder"]["id"] == fid2
    upd = client.put(f"/api/v1/questions/{q2['id']}", json={**body, "folder_id": None}).json()
    assert upd["folder"] is None
    register(client, email="other@example.com")
    assert client.post("/api/v1/questions", json=body).status_code == 404


def test_choukai_scan_extracts_figure(client, env):
    register(client)
    fid = _folder(client, "Choukai")
    doc = client.post(f"{API}/documents", files={"file": ("chokai.png", _png(), "image/png")},
                      data={"folder_id": fid}).json()
    job = _run(client, doc["id"], vision=True)
    assert job["status"] == "awaiting_review", job
    c = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"][0]
    assert c["data"]["include_figure"] is True and c["data"]["figure_description"]
    fig = client.get(f"{API}/candidates/{c['id']}/figure")
    assert fig.status_code == 200 and fig.headers["content-type"] == "image/png"
    assert Image.open(io.BytesIO(fig.content)).size[0] > 10

    data = {**c["data"], "figure_description": "Empat gambar: ruang rapat, lobi, kantin, perpustakaan."}
    assert client.patch(f"{API}/candidates/{c['id']}", json=data).status_code == 200
    out = client.post(f"{API}/candidates/approve", json={"ids": [c["id"]]}).json()
    assert out["approved"] == 1, out
    q = client.get(f"/api/v1/questions/{out['question_ids'][0]}").json()
    assert q["image"] is not None and q["folder"]["id"] == fid
    desc = [e for e in q["explanations"] if e["kind"] == "image_description"]
    assert desc and desc[0]["origin"] == "user" and "ruang rapat" in desc[0]["content"]["text"]
    # gambar hasil potongan tersimpan di folder yang sama
    br = client.get(f"/api/v1/media/browse?folder_id={fid}").json()
    assert any(a["kind"] == "image" and a["question_count"] == 1 for a in br["assets"])

    # enrich ikut mengirim gambar dan mengisi penjelasan gambar AI bila belum ada yang diedit user
    client.post(f"/api/v1/ai/consent", json={"consent": True})
    r = client.post(f"/api/v1/questions/{q['id']}/enrich")
    assert r.status_code == 200, r.text
    after = client.get(f"/api/v1/questions/{q['id']}").json()
    desc = [e for e in after["explanations"] if e["kind"] == "image_description"]
    assert desc[0]["origin"] == "user" and "ruang rapat" in desc[0]["content"]["text"]  # tulisan user tidak ditimpa AI


def test_transcribe_audio_with_mock(client, env):
    register(client)
    a = client.post("/api/v1/media/assets/upload", files={"file": ("track.mp3", MP3)}).json()
    r = client.post(f"/api/v1/media/assets/{a['id']}/transcribe")
    assert r.status_code == 200, r.text
    t = r.json()
    assert t["transcript_origin"] == "ai_generated" and t["transcript_segments"] and t["transcript_vocab"]
    assert t["transcript_segments"][0]["start"] <= t["transcript_segments"][-1]["start"]
    assert "[MOCK]" in t["transcript_ja"]
    # transkrip AI boleh dibuat ulang
    assert client.post(f"/api/v1/media/assets/{a['id']}/transcribe").status_code == 200
    # setelah diedit user, perlu overwrite
    e = client.patch(f"/api/v1/media/assets/{a['id']}", json={"transcript_ja": "男：skrip saya"}).json()
    assert e["transcript_origin"] == "user" and e["transcript_segments"] is None
    assert client.post(f"/api/v1/media/assets/{a['id']}/transcribe").status_code == 409
    assert client.post(f"/api/v1/media/assets/{a['id']}/transcribe?overwrite=true").status_code == 200
    # gambar tidak bisa ditranskrip
    img = client.post("/api/v1/media/assets/upload", files={"file": ("a.png", _png())}).json()
    assert client.post(f"/api/v1/media/assets/{img['id']}/transcribe").status_code == 422

    # kosakata transkrip masuk Kosakata Library
    v = client.get("/api/v1/library/vocabulary").json()
    w = next(i for i in v["items"] if i["audio_count"] == 1)
    d = client.get(f"/api/v1/library/vocabulary/detail?word={w['word']}").json()
    assert d["audios"][0]["id"] == a["id"]


def test_kanji_and_vocabulary_library(client, env):
    register(client)
    body = {"category": "grammar", "stem_ja": "会議の資料を準備する（　）。", "options": [{"text_ja": "べき"}, {"text_ja": "ため"}]}
    q = client.post("/api/v1/questions", json=body).json()
    client.post("/api/v1/ai/consent", json={"consent": True})
    assert client.post(f"/api/v1/questions/{q['id']}/enrich").status_code == 200

    k = client.get("/api/v1/library/kanji").json()
    chars = {i["character"]: i for i in k["items"]}
    assert "会" in chars and chars["会"]["question_count"] >= 1
    d = client.get("/api/v1/library/kanji/会").json()
    assert any(x["id"] == q["id"] for x in d["questions"])
    assert client.get("/api/v1/library/kanji/a").status_code == 422

    v = client.get("/api/v1/library/vocabulary").json()
    assert v["total"] >= 1
    word = v["items"][0]["word"]
    # simpan ke kartu, lalu library menandai sudah tersimpan
    item = v["items"][0]
    client.post("/api/v1/cards", json={"kind": "vocabulary", "term": word, "reading": item["reading"],
                                       "meaning_id": item["meaning_id"] or "-", "from_ai": True})
    saved = client.get("/api/v1/library/vocabulary?saved=true").json()
    assert any(i["word"] == word and i["card_id"] for i in saved["items"])
    # isolasi: user lain tidak melihat kosakata soal milik user pertama
    register(client, email="other2@example.com")
    assert client.get("/api/v1/library/vocabulary").json()["total"] == 0


def test_kanji_detail_reference_and_ai_note(client, env):
    register(client)
    # Kanji yang belum ada di soal tetap punya data referensi terbuka (KANJIDIC2/JMdict)
    d = client.get("/api/v1/library/kanji/翻").json()
    assert d["has_reference"] and d["strokes"] == 18 and d["frequency"] == 1465 and d["jlpt"] == 1
    assert d["radical"]["character"] == "羽" and d["radical"]["number"] == 124
    assert "ホン" in d["onyomi"] and any(w["word"] == "翻訳" for w in d["common_words"])
    assert d["note"] is None and d["meaning_id"] is None and "KANJIDIC2" in d["attribution"]
    # pencarian berdasarkan bacaan kun/on dan arti Inggris
    hits = client.get("/api/v1/library/kanji?q=ひるがえ").json()["items"]
    assert any(i["character"] == "翻" for i in hits)
    assert any(i["character"] == "翻" for i in client.get("/api/v1/library/kanji?q=ホン").json()["items"])

    client.post("/api/v1/ai/consent", json={"consent": True})
    r = client.post("/api/v1/library/kanji/翻/explain")
    assert r.status_code == 200, r.text
    n = r.json()["note"]
    assert n["origin"] == "ai_generated" and n["examples"][0]["tokens"]
    assert all(rk["character"] != "翻" for rk in n["related_kanji"])
    assert r.json()["meaning_id"].startswith("[MOCK]")
    # catatan per user
    register(client, email="other3@example.com")
    assert client.get("/api/v1/library/kanji/翻").json()["note"] is None
    assert client.get("/api/v1/library/kanji/x").status_code == 422
