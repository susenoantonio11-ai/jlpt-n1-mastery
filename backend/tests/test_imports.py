"""Pipeline import end-to-end dengan provider AI tiruan (mock) dan storage lokal."""
import io

import pytest
from docx import Document as DocxDocument

from app.ai.providers import get_provider
from app.core.config import get_settings
from app.services import storage as storage_mod
from tests.conftest import register_admin as register

API = "/api/v1/imports"

SAMPLE = """問題1 次の文の（　　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。
1. 彼は忙しい（　　）、毎日ジムに通っている。
1. にもかかわらず  2. からには  3. ものの  4. どころか
2. 雨が降ろう（　　）、試合は予定通り行われる。
1. が  2. と  3. に  4. を
正解：2
3. 社長の許可（　　）、この部屋には入れない。
① なしには
② ばかりか
③ のみならず
④ をよそに

【解答】
1-1 3-1
"""


@pytest.fixture
def mock_ai(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "ai_provider", "mock")
    monkeypatch.setattr(s, "storage_backend", "local")
    monkeypatch.setattr(s, "storage_local_dir", str(tmp_path / "storage"))
    storage_mod._cache.clear()
    get_provider.cache_clear()
    yield s
    storage_mod._cache.clear()
    get_provider.cache_clear()


@pytest.fixture
def no_ai(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "ai_provider", "none")
    monkeypatch.setattr(s, "storage_backend", "local")
    monkeypatch.setattr(s, "storage_local_dir", str(tmp_path / "storage"))
    storage_mod._cache.clear()
    get_provider.cache_clear()
    yield s
    storage_mod._cache.clear()
    get_provider.cache_clear()


def _upload(client, name="latihan.txt", data=SAMPLE.encode("utf-8")):
    return client.post(f"{API}/documents", files={"file": (name, data, "application/octet-stream")})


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


def test_requires_login(client):
    assert client.get(f"{API}/config").status_code == 401


def test_config_reports_provider(client, mock_ai):
    register(client)
    c = client.get(f"{API}/config").json()
    assert c["upload_mode"] == "direct"
    assert c["ai_provider"] == "mock" and c["ai_configured"] is True
    assert "pdf" in c["accepted_extensions"]


def test_upload_rejects_bad_type_and_dedupes(client, mock_ai):
    register(client)
    r = _upload(client, name="virus.exe", data=b"MZ\x90\x00")
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "unsupported_type"
    # PDF palsu (ekstensi pdf, isi bukan PDF) ditolak
    assert _upload(client, name="palsu.pdf", data=b"hello").status_code == 422
    r1 = _upload(client)
    assert r1.status_code == 201, r1.text
    r2 = _upload(client, name="nama-lain.txt")
    assert r2.json()["duplicate"] is True and r2.json()["id"] == r1.json()["id"]


def test_rights_confirmation_and_ai_consent_required(client, mock_ai):
    register(client)
    doc = _upload(client).json()
    r = client.post(f"{API}/documents/{doc['id']}/jobs", json={"rights_confirmed": False, "use_ai": True, "ai_consent": True})
    assert r.status_code == 422
    r = client.post(f"{API}/documents/{doc['id']}/jobs", json={"rights_confirmed": True, "use_ai": True, "ai_consent": False})
    assert r.status_code == 422 and r.json()["error"]["code"] == "ai_consent_required"


def test_full_pipeline_with_mock_ai(client, mock_ai):
    register(client)
    doc = _upload(client).json()
    job = _run(client, doc["id"])
    assert job["status"] == "awaiting_review", job
    assert job["candidates"] == 3
    assert job["llm_provider"] == "mock"
    assert job["answer_key_found"] == 2

    items = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    by_num = {c["number"]: c for c in items}
    # Soal 1: kunci dari daftar 【解答】 di akhir dokumen
    assert by_num["1"]["answer_source"] == "document" and by_num["1"]["data"]["correct_position"] == 1
    # Soal 2: kunci inline 正解：2
    assert by_num["2"]["answer_origin"] == "source_document" and by_num["2"]["data"]["correct_position"] == 2
    assert by_num["2"]["answer_evidence"]
    # Soal 3: ada di daftar kunci (3-1) jadi sumbernya dokumen
    assert by_num["3"]["answer_source"] == "document"
    assert by_num["1"]["data"]["stem_ja"] == "彼は忙しい（　　）、毎日ジムに通っている。"
    assert by_num["3"]["data"]["options"] == ["なしには", "ばかりか", "のみならず", "をよそに"]

    r = client.post(f"{API}/candidates/approve", json={"ids": [by_num["1"]["id"], by_num["2"]["id"]], "tags": ["import"]})
    out = r.json()
    assert out["approved"] == 2, out
    q = client.get(f"/api/v1/questions/{out['question_ids'][0]}").json()
    assert q["source_type"] == "document" and q["answer_origin"] == "source_document"
    assert q["verification_status"] == "verified"
    assert "import" in q["tags"]

    # approve ulang tidak membuat soal ganda
    again = client.post(f"{API}/candidates/approve", json={"ids": [by_num["1"]["id"]]}).json()
    assert again["approved"] == 0 and again["skipped"]

    assert client.post(f"{API}/candidates/reject", json={"ids": [by_num["3"]["id"]]}).json()["rejected"] == 1
    assert client.get(f"{API}/jobs/{job['id']}").json()["status"] == "completed"
    docs = client.get(f"{API}/documents").json()
    assert docs[0]["questions_saved"] == 2


def test_ai_suggested_answer_stays_unverified(client, mock_ai):
    register(client)
    text = "1. 彼の話は（　　）信じがたい。\n1. にわかに  2. いまさら  3. おもむろに  4. かろうじて\n"
    doc = _upload(client, name="tanpa-kunci.txt", data=text.encode()).json()
    job = _run(client, doc["id"])
    c = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"][0]
    assert c["answer_source"] == "ai_suggested" and c["answer_origin"] == "ai_suggested"
    out = client.post(f"{API}/candidates/approve", json={"ids": [c["id"]]}).json()
    q = client.get(f"/api/v1/questions/{out['question_ids'][0]}").json()
    assert q["answer_origin"] == "ai_suggested"
    assert q["verification_status"] == "needs_review"


def test_edit_candidate_then_user_verified(client, mock_ai):
    register(client)
    text = "1. 彼の話は（　　）信じがたい。\n1. にわかに  2. いまさら  3. おもむろに  4. かろうじて\n"
    doc = _upload(client, name="edit.txt", data=text.encode()).json()
    job = _run(client, doc["id"])
    c = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"][0]
    data = {**c["data"], "correct_position": 1, "answer_confirmed": True, "difficulty": 4}
    r = client.patch(f"{API}/candidates/{c['id']}", json=data)
    assert r.status_code == 200 and r.json()["edited"] is True
    # validasi: pilihan duplikat ditolak
    bad = {**data, "options": ["a", "a", "b", "c"]}
    assert client.patch(f"{API}/candidates/{c['id']}", json=bad).status_code == 422
    out = client.post(f"{API}/candidates/approve", json={"ids": [c["id"]]}).json()
    q = client.get(f"/api/v1/questions/{out['question_ids'][0]}").json()
    assert q["answer_origin"] == "user_verified" and q["verification_status"] == "verified"
    assert q["difficulty"] == 4
    assert client.patch(f"{API}/candidates/{c['id']}", json=data).status_code == 409


def test_rule_mode_without_ai_and_docx(client, no_ai):
    register(client)
    assert client.get(f"{API}/config").json()["ai_configured"] is False
    d = DocxDocument()
    for line in SAMPLE.splitlines():
        d.add_paragraph(line)
    buf = io.BytesIO()
    d.save(buf)
    doc = _upload(client, name="latihan.docx", data=buf.getvalue()).json()
    job = _run(client, doc["id"], use_ai=True, ai_consent=False)  # AI tidak aktif: otomatis mode pola teks
    assert job["engine"] == "rule"
    assert job["status"] == "awaiting_review"
    assert job["candidates"] == 3
    assert any("tanpa AI" in w for w in job["warnings"])


def test_image_in_rule_mode_uses_local_ocr_not_ai(client, no_ai, monkeypatch):
    """Gambar/scan tanpa AI tidak lagi ditolak "aktifkan AI": dibaca OCR lokal. Gambar rusak = unit gagal jelas."""
    from app.services import local_ocr
    monkeypatch.setattr(local_ocr, "detect", lambda *a: local_ocr.OcrStatus(True, "tesseract-test jpn", "jpn", None))
    register(client)
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    doc = _upload(client, name="scan.png", data=png).json()
    r = client.post(f"{API}/documents/{doc['id']}/jobs", json={"rights_confirmed": True, "use_ai": False})
    assert r.status_code == 201, r.text
    assert r.json()["units"][0]["method"] == "local_ocr" and "Aktifkan AI" not in r.text
    job = client.post(f"{API}/jobs/{r.json()['id']}/step").json()
    assert job["units"][0]["status"] == "failed" and "Gambar tidak bisa dibuka" in job["units"][0]["error"]


def test_isolation_between_users(client, mock_ai):
    register(client)
    doc = _upload(client).json()
    job = _run(client, doc["id"])
    client.cookies.clear()
    register(client, email="other@example.com")
    assert client.get(f"{API}/documents/{doc['id']}").status_code == 404
    assert client.get(f"{API}/jobs/{job['id']}").status_code == 404
    assert client.get(f"{API}/jobs/{job['id']}/candidates").status_code == 404
    assert client.get(f"{API}/documents").json() == []


def test_delete_document_and_file_preview(client, mock_ai):
    register(client)
    doc = _upload(client).json()
    f = client.get(f"{API}/documents/{doc['id']}/file")
    assert f.status_code == 200 and "問題1" in f.text
    assert client.delete(f"{API}/documents/{doc['id']}").status_code == 204
    assert client.get(f"{API}/documents/{doc['id']}").status_code == 404
    # upload ulang file yang sama setelah dihapus tetap bisa
    r = _upload(client)
    assert r.status_code == 201 and r.json()["duplicate"] is False


def test_upload_unavailable_on_vercel_without_blob(client, monkeypatch, tmp_path):
    s = get_settings()
    monkeypatch.setattr(s, "storage_backend", "auto")
    monkeypatch.delenv("BLOB_READ_WRITE_TOKEN", raising=False)
    monkeypatch.delenv("BLOB_STORE_ID", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    register(client)
    assert client.get(f"{API}/config").json()["upload_mode"] == "unavailable"
    r = _upload(client)
    assert r.status_code == 503 and r.json()["error"]["code"] == "storage_not_configured"


def test_summary_counts_real_data(client, mock_ai):
    register(client)
    empty = client.get(f"{API}/summary").json()
    assert empty == {"total_documents": 0, "documents_week": 0, "questions_extracted": 0, "questions_week": 0,
                     "vocabulary_added": 0, "vocabulary_week": 0, "kanji_added": 0, "kanji_week": 0}
    doc = _upload(client).json()
    job = _run(client, doc["id"])
    items = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    qid = client.post(f"{API}/candidates/approve", json={"ids": [items[0]["id"]]}).json()["question_ids"][0]
    # kartu yang disimpan dari soal hasil import dihitung sebagai kosakata/kanji dari dokumen itu
    client.post("/api/v1/cards", json={"kind": "vocabulary", "term": "忙しい", "reading": "いそがしい", "meaning_id": "sibuk",
                                       "source_question_id": qid})
    client.post("/api/v1/cards", json={"kind": "kanji", "term": "忙", "meaning_id": "sibuk", "source_question_id": qid})
    client.post("/api/v1/cards", json={"kind": "kanji", "term": "雨", "meaning_id": "hujan"})  # bukan dari dokumen
    s = client.get(f"{API}/summary").json()
    assert s["total_documents"] == 1 and s["documents_week"] == 1
    assert s["questions_extracted"] == 3 and s["questions_week"] == 3
    assert s["vocabulary_added"] == 1 and s["kanji_added"] == 1 and s["kanji_week"] == 1
    d = client.get(f"{API}/documents").json()[0]
    assert d["vocabulary_added"] == 1 and d["kanji_added"] == 1


def test_document_download_param(client, mock_ai):
    register(client)
    doc = _upload(client).json()
    inline = client.get(f"{API}/documents/{doc['id']}/file")
    assert inline.headers["content-disposition"].startswith("inline")
    dl = client.get(f"{API}/documents/{doc['id']}/file?download=true")
    assert dl.status_code == 200 and dl.headers["content-disposition"].startswith("attachment")
