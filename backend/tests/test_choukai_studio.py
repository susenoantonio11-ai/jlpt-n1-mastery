"""Choukai Studio: deteksi PDF digabung dengan deteksi audio per Mondai + nomor, edit manual, publish."""
import io

import pypdf

from app.services import choukai_pdf as cp
from tests.conftest import register_admin as register
from tests.test_choukai_api import _audio_with_transcript, _template, local_storage  # noqa: F401
from tests.test_choukai_pdf import LISTENING
from tests.test_choukai_structure import build_exam

# Kunci tabel 聴解 sampel N1 2015 (37 sel: 問題5 3番 berisi 質問1 dan 質問2)
KEY = {1: [2, 3, 3, 2, 1, 2], 2: [2, 2, 3, 4, 3, 1, 4], 3: [4, 1, 4, 3, 2, 1],
       4: [3, 1, 3, 2, 2, 1, 1, 3, 3, 1, 2, 3, 1, 1], 5: [1, 2, (1, 4)]}


def _fake_result(keys=KEY):
    ks = []
    for m, vals in keys.items():
        for n, v in enumerate(vals, start=1):
            if isinstance(v, tuple):
                ks += [cp.KeyOut(m, n, s, a, 4, [0, 0, 1, 1], 1.0) for s, a in enumerate(v, start=1)]
            else:
                ks.append(cp.KeyOut(m, n, 0, v, 4, [0, 0, 1, 1], 1.0))
    pages = [{"page": p, "method": "ocr", "kind": "listening", "chars": 300, "confidence": 0.92} for p in (1, 2, 3)]
    pages.append({"page": 4, "method": "text_layer", "kind": "answer_key", "chars": 580, "confidence": 1.0})
    return cp.PdfResult(pages, cp.parse_listening(LISTENING), cp.KeyTableOut(page=4, keys=ks), [])


def _pdf_bytes():
    w = pypdf.PdfWriter()
    for _ in range(4):
        w.add_blank_page(595, 842)
    buf = io.BytesIO()
    w.write(buf)
    return buf.getvalue()


def _setup(client, db, monkeypatch, auto_publish=False, result=None):
    register(client)
    tpl = _template(client)
    segs, _ = build_exam()
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"],
                                                      "auto_publish": auto_publish}).json()
    doc = client.post("/api/v1/imports/documents", files={"file": ("2015.12.N1.pdf", _pdf_bytes(), "application/pdf")})
    assert doc.status_code == 201, doc.text
    monkeypatch.setattr(cp, "extract", lambda *a, **k: result or _fake_result())
    return exam, doc.json()


def _questions(client, exam_id):
    exam = client.get(f"/api/v1/choukai/exams/{exam_id}").json()
    return exam, {(s["mondai_number"], q["question_number"], q["sub_number"]): q
                  for s in exam["sections"] for q in s["questions"]}


def test_pdf_extraction_merges_by_mondai_and_number(client, local_storage, db, monkeypatch):  # noqa: F811
    exam, doc = _setup(client, db, monkeypatch)
    r = client.post(f"/api/v1/choukai/exams/{exam['id']}/pdf", json={"document_id": doc["id"], "page_from": 1,
                                                                    "page_to": 4})
    assert r.status_code == 202, r.text
    ext = client.get(f"/api/v1/choukai/exams/{exam['id']}/pdf").json()
    assert ext["status"] == "completed" and ext["progress"] == 100 and ext["keys"] == 37
    assert [p["kind"] for p in ext["pages"]] == ["listening"] * 3 + ["answer_key"]
    exam, qs = _questions(client, exam["id"])
    # Mondai 1/2: pilihan deskriptif dari PDF + kunci dari tabel
    q11 = qs[(1, 1, 0)]
    assert q11["form_type"] == "descriptive" and q11["options"][0]["text"] == "郵便局に不在届を出す"
    assert q11["correct_option"] == 2 and q11["key_status"] == "verified_pdf" and q11["answer_source"] == "verified"
    assert q11["instruction"].startswith("問題1") and q11["source_page"] == 1 and q11["key_page"] == 4
    # Mondai 3/4: angka saja; Mondai 4 hanya 1–3
    assert qs[(3, 1, 0)]["form_type"] == "number" and qs[(3, 1, 0)]["options"] == []
    assert {qs[(4, n, 0)]["option_count"] for n in range(1, 15)} == {3}
    assert [qs[(4, n, 0)]["correct_option"] for n in range(1, 15)] == KEY[4]
    # Mondai 5 3番: dua sub-soal berbagi klip audio yang sama, kunci tidak bergeser
    s1, s2 = qs[(5, 3, 1)], qs[(5, 3, 2)]
    assert (s1["audio_start"], s1["audio_end"]) == (s2["audio_start"], s2["audio_end"])
    assert (s1["correct_option"], s2["correct_option"]) == (1, 4) and (5, 3, 0) not in qs
    assert qs[(5, 2, 0)]["correct_option"] == 2
    # Mondai 2 soal 2..7 tidak tercetak di PDF sampel: kunci tetap dari tabel, ketidaksesuaian dicatat
    assert qs[(2, 7, 0)]["correct_option"] == 4 and qs[(2, 7, 0)]["options"] == []
    codes = {(a["code"], a.get("mondai"), a.get("question")) for a in ext["anomalies"]}
    assert ("pdf_question_not_printed", 2, 7) in codes
    assert not any(c[0] == "key_count_mismatch" for c in codes)
    assert sum(len(s["questions"]) for s in exam["sections"]) == 37


def test_manual_edits_survive_pdf_reapply_and_audio_redetect(client, local_storage, db, monkeypatch):  # noqa: F811
    exam, doc = _setup(client, db, monkeypatch)
    client.post(f"/api/v1/choukai/exams/{exam['id']}/pdf", json={"document_id": doc["id"]})
    _, qs = _questions(client, exam["id"])
    q12 = qs[(1, 2, 0)]
    long_text = "資料をコピーする（OCR 修正）\n" + "長い説明。" * 300
    opts = [{"text": o["text"]} for o in q12["options"]]
    opts[1]["text"] = long_text
    r = client.patch(f"/api/v1/choukai/questions/{q12['id']}",
                     json={"options": opts, "explanation": "解説 " * 1000, "instruction": "指示\n" * 200})
    assert r.status_code == 200, r.text
    assert r.json()["options"][1]["text"] == long_text and len(r.json()["explanation"]) == 3000
    # Terapkan ulang PDF: edit manual dipertahankan
    client.post(f"/api/v1/choukai/exams/{exam['id']}/pdf/apply")
    _, qs = _questions(client, exam["id"])
    assert qs[(1, 2, 0)]["options"][1]["text"] == long_text and qs[(1, 2, 0)]["instruction"].startswith("指示")
    # Deteksi ulang audio: struktur dibuat ulang, isi soal (teks, pilihan, kunci, sub-soal) tetap ada
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/detect", json={}).status_code == 200
    _, qs = _questions(client, exam["id"])
    assert qs[(1, 2, 0)]["options"][1]["text"] == long_text and qs[(1, 2, 0)]["correct_option"] == 3
    assert (qs[(5, 3, 1)]["correct_option"], qs[(5, 3, 2)]["correct_option"]) == (1, 4)
    # Kunci yang diverifikasi manual tidak ditimpa PDF; perbedaannya dicatat
    client.patch(f"/api/v1/choukai/questions/{qs[(1, 1, 0)]['id']}",
                 json={"correct_option": 4, "key_status": "manually_verified"})
    ext = client.post(f"/api/v1/choukai/exams/{exam['id']}/pdf/apply").json()
    _, qs = _questions(client, exam["id"])
    assert qs[(1, 1, 0)]["correct_option"] == 4 and qs[(1, 1, 0)]["key_status"] == "manually_verified"
    assert any(a["code"] == "key_manual_differs" for a in ext["anomalies"])


def test_publish_studio_result_to_question_bank_and_modes(client, local_storage, db, monkeypatch):  # noqa: F811
    exam, doc = _setup(client, db, monkeypatch, auto_publish=True)
    client.post(f"/api/v1/choukai/exams/{exam['id']}/pdf", json={"document_id": doc["id"]})
    exam, _ = _questions(client, exam["id"])
    assert exam["status"] == "published"
    bank = client.get("/api/v1/questions", params={"category": "listening", "page_size": 100}).json()
    items = bank["items"] if isinstance(bank, dict) else bank
    assert len(items) == 37
    details = [client.get(f"/api/v1/questions/{i['id']}").json() for i in items]
    detail = next(d for d in details if d["prompt_ja"].endswith("問題1 1番"))
    assert detail["options"][0]["text_ja"] == "郵便局に不在届を出す"
    assert sum(o["is_correct"] for o in detail["options"]) == 1 and detail["options"][1]["is_correct"]
    assert any(d["prompt_ja"].endswith("3番 質問2") for d in details)
    # Exam Mode: lembar soal memuat teks pilihan, tanpa kunci
    view = client.get(f"/api/v1/choukai/exams/{exam['id']}/exam").json()
    first = view["questions"][0]
    assert first["form_type"] == "descriptive" and len(first["options"]) == 4 and "correct_option" not in first
    assert len(view["questions"]) == 37
    # Learning Mode: kunci + teks pilihan
    learn = client.get(f"/api/v1/choukai/exams/{exam['id']}/learning").json()
    assert learn["questions"][0]["options"][1]["text"] == "管理会社に連絡する"


def test_unverified_key_is_not_scored(client, local_storage, db, monkeypatch):  # noqa: F811
    exam, _ = _setup(client, db, monkeypatch)
    _, qs = _questions(client, exam["id"])
    q = qs[(1, 1, 0)]
    client.patch(f"/api/v1/choukai/questions/{q['id']}", json={"correct_option": 2, "key_status": "uncertain"})
    att = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts", json={"mode": "exam"}).json()
    client.patch(f"/api/v1/choukai/attempts/{att['id']}",
                 json={"responses": [{"question_id": q["id"], "selected_option": 2}]})
    res = client.post(f"/api/v1/choukai/attempts/{att['id']}/submit").json()["result"]
    one = next(x for x in res["questions"] if x["id"] == q["id"])
    assert one["result"] == "no_key" and res["with_key"] == 0


def test_pdf_extraction_failure_is_reported(client, local_storage, db, monkeypatch):  # noqa: F811
    exam, doc = _setup(client, db, monkeypatch)

    def boom(*a, **k):
        raise cp.OcrUnavailable("OCR Jepang (Tesseract) belum terpasang di server")
    monkeypatch.setattr(cp, "extract", boom)
    client.post(f"/api/v1/choukai/exams/{exam['id']}/pdf", json={"document_id": doc["id"]})
    ext = client.get(f"/api/v1/choukai/exams/{exam['id']}/pdf").json()
    assert ext["status"] == "failed" and "Tesseract" in ext["error_message"]
    # Bukan PDF / bukan milik user
    other = client.post(f"/api/v1/choukai/exams/{exam['id']}/pdf", json={"document_id": exam["id"]})
    assert other.status_code == 404
