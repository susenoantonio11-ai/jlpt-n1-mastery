"""Grammar Library per level + import dokumen grammar (AI mock)."""
import io
import zipfile

import pytest
from docx import Document as DocxDocument
from PIL import Image

from app.ai.providers import get_provider
from app.core.config import get_settings
from app.models import GrammarPattern
from app.models.enums import ContentOrigin, GrammarLevelSource, VerificationStatus
from app.services import storage as storage_mod
from tests.conftest import register_admin as register

API = "/api/v1/grammar"
DOC = """N2 文法
～ものの：walaupun
例：大学を出たものの、仕事が見つからない。（Walaupun lulus universitas, belum dapat kerja.）
単語：納得（なっとく）
漢字：納
～にすぎない - hanya; tidak lebih dari
例文：それはうわさにすぎない。
～ばかりか：bukan hanya ... tetapi juga
例：彼は英語ばかりか、中国語も話せる。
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


def _system_pattern(db, pattern="～にすぎない", level=2):
    g = GrammarPattern(pattern=pattern, reading=pattern.strip("～"), meaning_id="hanya", formation="N + にすぎない",
                       jlpt_level=level, level_source=GrammarLevelSource.SEED, origin=ContentOrigin.USER,
                       verification_status=VerificationStatus.NEEDS_REVIEW, examples=[])
    db.add(g)
    db.commit()
    return g


def _upload(client, name, data):
    r = client.post("/api/v1/imports/documents", files={"file": (name, data, "application/octet-stream")})
    assert r.status_code == 201, r.text
    return r.json()


def _run(client, doc_id, **kw):
    r = client.post(f"{API}/imports/jobs", json={"document_id": doc_id, "ai_consent": True, **kw})
    assert r.status_code == 201, r.text
    job = r.json()
    for _ in range(20):
        if job["history_status"] != "processing":
            break
        job = client.post(f"{API}/imports/jobs/{job['id']}/step").json()
    return job


def _docx(text: str) -> bytes:
    d = DocxDocument()
    for line in text.strip().split("\n"):
        d.add_paragraph(line)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def _xlsx(rows: list[list[str]]) -> bytes:
    """XLSX minimal (inline string) tanpa openpyxl."""
    def cell(ref, v):
        return f'<c r="{ref}" t="inlineStr"><is><t>{v}</t></is></c>'
    body = "".join(f'<row r="{i + 1}">' + "".join(cell(f"{chr(65 + j)}{i + 1}", v) for j, v in enumerate(r)) + "</row>"
                   for i, r in enumerate(rows))
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    rns = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        z.writestr("xl/workbook.xml", f'<workbook {ns} {rns}><sheets><sheet name="N3" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {ns}><sheetData>{body}</sheetData></worksheet>")
    return buf.getvalue()


def _scan_pdf() -> bytes:
    img = Image.new("RGB", (400, 560), "white")
    buf = io.BytesIO()
    img.save(buf, format="PDF")
    return buf.getvalue()


def test_levels_and_filters_with_system_and_own(client, db, mock_ai):
    _system_pattern(db, "～にすぎない", 2)
    _system_pattern(db, "～たい", 5)
    register(client)
    lv = {x["level"]: x for x in client.get(f"{API}/facets").json()["levels"]}
    assert set(lv) == {0, 1, 2, 3, 4, 5}
    assert lv[0]["total"] == 2 and lv[2]["total"] == 1 and lv[5]["total"] == 1 and lv[1]["total"] == 0
    assert [g["pattern"] for g in client.get(API, params={"level": 5}).json()] == ["～たい"]
    # Pencarian romaji dan arti
    assert client.get(API, params={"q": "nisuginai"}).json()[0]["pattern"] == "～にすぎない"
    assert client.get(API, params={"q": "hanya"}).json()
    # Pola sistem tidak bisa diedit
    gid = client.get(API, params={"level": 2}).json()[0]["id"]
    r = client.patch(f"{API}/{gid}", json={"pattern": "～にすぎない", "meaning_id": "x"})
    assert r.status_code == 403
    # Status belajar per user
    r = client.put(f"{API}/{gid}/state", json={"status": "mastered", "favorite": True, "note": "catatan", "studied": True})
    assert r.status_code == 200 and r.json()["status"] == "mastered"
    lv = {x["level"]: x for x in client.get(f"{API}/facets").json()["levels"]}
    assert lv[2]["mastered"] == 1 and lv[2]["progress_pct"] == 100 and lv[0]["favorite"] == 1
    assert len(client.get(API, params={"favorite": True}).json()) == 1
    assert len(client.get(API, params={"status": "new"}).json()) == 1
    assert client.get(API, params={"sort": "studied"}).json()[0]["id"] == gid


def test_manual_add_with_ai_assist_and_duplicates(client, db, mock_ai):
    _system_pattern(db, "～にすぎない", 2)
    register(client)
    client.post("/api/v1/ai/consent", json={"consent": True})
    a = client.post(f"{API}/assist", json={"pattern": "～ないことには"})
    assert a.status_code == 200, a.text
    a = a.json()
    assert a["draft"]["meaning_id"].startswith("[MOCK]") and len(a["draft"]["examples"]) == 3
    assert "meaning_id" in a["ai_fields"] and a["predicted_level"] == 2
    body = {**a["draft"], "jlpt_level": 1, "ai_fields": [f for f in a["ai_fields"] if f != "meaning_id"],
            "meaning_id": "kalau tidak ... maka tidak bisa"}
    r = client.post(API, json=body)
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["jlpt_level"] == 1 and d["level_source"] == "user" and d["editable"]
    assert d["field_origin"]["meaning_id"] == "user" and d["field_origin"]["explanation_id"] == "ai_generated"
    assert d["romaji"] == "naikotoniha"
    # Contoh punya bacaan hiragana (analisis morfologi)
    assert all(x["reading"] for x in d["examples"]) and any(t["r"] for t in d["examples"][0]["tokens"])
    # Duplikat: dengan variasi tilde/spasi
    r = client.post(API, json={**body, "pattern": "〜 ないことには"})
    assert r.status_code == 409 and r.json()["error"]["existing_id"] == d["id"]
    r = client.post(API, json={"pattern": "にすぎない", "jlpt_level": 2})
    assert r.status_code == 409
    # Edit milik sendiri: ubah level -> sumber level user
    r = client.patch(f"{API}/{d['id']}", json={**body, "jlpt_level": 2, "nuance": "ditulis sendiri", "ai_fields": []})
    assert r.status_code == 200 and r.json()["jlpt_level"] == 2 and r.json()["field_origin"]["nuance"] == "user"
    assert client.delete(f"{API}/{d['id']}").status_code == 204


def test_import_docx_extracts_classifies_and_imports(client, db, mock_ai):
    _system_pattern(db, "～にすぎない", 1)  # library mencatat N1, dokumen menyebut N2
    register(client)
    docx_bytes = _docx(DOC)
    doc = _upload(client, "grammar.docx", docx_bytes)
    job = _run(client, doc["id"])
    assert job["history_status"] == "review_required", job
    assert job["extracted"] == 3
    kinds = {i["kind"] for i in job["ignored_examples"]}
    assert {"vocabulary", "kanji"} <= kinds  # kosakata/kanji tidak jadi pola
    cands = client.get(f"{API}/imports/jobs/{job['id']}/candidates").json()
    by = {c["draft"]["pattern"]: c for c in cands}
    assert set(by) == {"～ものの", "～にすぎない", "～ばかりか"}
    mono = by["～ものの"]
    assert mono["level"] == 2 and mono["level_source"] == "document" and not mono["level_needs_review"]
    assert mono["draft"]["examples"][0]["origin"] == "source"
    assert mono["draft"]["examples"][0]["ja"] == "大学を出たものの、仕事が見つからない。"
    assert mono["field_origin"]["meaning_id"] == "ai_generated" and mono["from_document"]["meaning"] == "walaupun"
    assert mono["draft"]["meaning_en"] and mono["draft"]["meaning_id"]
    sug = by["～にすぎない"]
    assert sug["duplicate_status"] == "duplicate_system" and sug["suggested_action"] == "add_examples"
    assert sug["level_needs_review"] and "library" in sug["level_note"]
    # Edit kandidat dan ganti level
    edited = {**by["～ばかりか"]["draft"], "meaning_id": "bukan hanya"}
    r = client.patch(f"{API}/imports/candidates/{by['～ばかりか']['id']}", json={"draft": edited, "level": 3})
    assert r.status_code == 200 and r.json()["level_source"] == "user" and r.json()["field_origin"]["meaning_id"] == "user"
    # Import yang dipilih saja
    r = client.post(f"{API}/imports/approve", json={"items": [{"id": by["～ものの"]["id"]}, {"id": by["～ばかりか"]["id"]},
                                                              {"id": sug["id"], "action": "add_examples"}]})
    out = r.json()
    assert out["created"] == 2 and out["examples_added"] == 3 and out["sources_added"] == 1, out
    lv3 = client.get(API, params={"level": 3}).json()
    assert [g["pattern"] for g in lv3] == ["～ばかりか"]
    d = client.get(f"{API}/{lv3[0]['id']}").json()
    assert d["sources"][0]["filename"] == "grammar.docx" and d["meaning_id"] == "bukan hanya"
    assert d["field_origin"]["meaning_id"] == "user"
    # Contoh tambahan untuk pola sistem tersimpan sebagai contoh pribadi
    sys_d = client.get(f"{API}/{sug['duplicate_id']}").json()
    assert any(x["personal"] for x in sys_d["examples"]) and sys_d["sources"][0]["personal"]
    hist = client.get(f"{API}/imports/jobs").json()
    assert hist[0]["history_status"] == "completed" and hist[0]["imported"] == 2 and hist[0]["approved"] == 3
    # Dokumen yang sama tidak diproses ulang: hasil lama dibuka lagi
    again = _upload(client, "grammar-copy.docx", docx_bytes)
    assert again["duplicate"]
    r = client.post(f"{API}/imports/jobs", json={"document_id": again["id"], "ai_consent": True}).json()
    assert r["reused"] and r["id"] == job["id"]
    # Duplikat dengan library sendiri terdeteksi di import berikutnya
    doc2 = _upload(client, "lagi.txt", "～ものの：walaupun\n例：雨だったものの、出かけた。\n".encode())
    job2 = _run(client, doc2["id"])
    c2 = client.get(f"{API}/imports/jobs/{job2['id']}/candidates").json()[0]
    assert c2["duplicate_status"] == "duplicate_own" and c2["suggested_action"] == "add_examples"
    r = client.post(f"{API}/imports/approve", json={"items": [{"id": c2["id"], "action": "create"}]}).json()
    assert r["created"] == 0 and r["skipped"]


def test_scanned_pdf_and_low_confidence_flag(client, mock_ai):
    register(client)
    doc = _upload(client, "scan.pdf", _scan_pdf())
    job = _run(client, doc["id"])
    assert job["history_status"] == "review_required"
    c = client.get(f"{API}/imports/jobs/{job['id']}/candidates").json()[0]
    assert c["draft"]["pattern"] == "～ないことには" and c["page"] == 1
    assert c["level_source"] == "ai" and c["level_needs_review"] and c["level_confidence"] < 0.75


def test_xlsx_and_rule_mode_without_ai(client, no_ai):
    register(client)
    data = _xlsx([["文型", "意味"], ["～ようにする", "berusaha agar"], ["例", "毎日運動するようにしている。"]])
    doc = _upload(client, "daftar.xlsx", data)
    assert doc["mime_type"].endswith("spreadsheetml.sheet")
    job = _run(client, doc["id"])
    assert job["engine"] == "rule" and job["history_status"] == "review_required"
    c = client.get(f"{API}/imports/jobs/{job['id']}/candidates").json()[0]
    assert c["draft"]["pattern"] == "～ようにする" and c["draft"]["meaning_id"] == "berusaha agar"
    assert c["field_origin"]["meaning_id"] == "source" and c["enrich_status"] == "skipped"
    assert c["level"] is None and c["level_needs_review"]
    r = client.post(f"{API}/imports/approve", json={"items": [{"id": c["id"]}]}).json()
    assert r["created"] == 0 and "level" in r["skipped"][0]["reason"]
    client.patch(f"{API}/imports/candidates/{c['id']}", json={"level": 3})
    assert client.post(f"{API}/imports/approve", json={"items": [{"id": c["id"]}]}).json()["created"] == 1


def test_reject_and_isolation(client, mock_ai):
    register(client)
    doc = _upload(client, "g.txt", DOC.encode())
    job = _run(client, doc["id"])
    cands = client.get(f"{API}/imports/jobs/{job['id']}/candidates").json()
    assert client.post(f"{API}/imports/reject", json={"ids": [cands[0]["id"]]}).json()["rejected"] == 1
    client.post(f"{API}/imports/approve", json={"items": [{"id": cands[1]["id"]}]})
    mine = client.get(API).json()
    assert len(mine) == 1
    client.cookies.clear()
    register(client, email="other@example.com")
    assert client.get(API).json() == []
    assert client.get(f"{API}/{mine[0]['id']}").status_code == 404
    assert client.get(f"{API}/imports/jobs/{job['id']}").status_code == 404
    assert client.get(f"{API}/imports/jobs").json() == []
    assert client.post(f"{API}/imports/approve", json={"items": [{"id": cands[2]["id"]}]}).status_code == 404
    # Job grammar tidak bisa dijalankan lewat endpoint import soal
    assert client.post(f"/api/v1/imports/jobs/{job['id']}/step").status_code == 404
