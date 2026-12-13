"""Question Bank berbasis folder: ringkasan per folder dan bagian ujian, filter section/unfiled."""
from sqlalchemy import select

from app.models import Question
from tests.conftest import register
from tests.test_questions import _payload, _system_question

API = "/api/v1/questions"


def _folder(client, name, level=None):
    body = {"name": name}
    if level:
        body["jlpt_level"] = level
    r = client.post("/api/v1/media/folders", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_bank_summary_counts_and_filters(client, db):
    register(client)
    f = _folder(client, "N1 2015 Juli", level=1)
    assert f["jlpt_level"] == 1
    empty = _folder(client, "Kosong")
    ids = {}
    for cat in ["kanji", "vocabulary", "grammar", "reading", "listening"]:
        r = client.post(API, json=_payload(category=cat, folder_id=f["id"], stem_ja=f"{cat}の問題"))
        assert r.status_code == 201, r.text
        ids[cat] = r.json()["id"]
    loose = client.post(API, json=_payload(category="grammar", stem_ja="フォルダなし", correct_position=None)).json()
    _system_question(db)  # soal contoh sistem tanpa folder

    # bookmark satu soal dan tandai satu soal perlu diklasifikasikan
    assert client.put(f"{API}/{ids['grammar']}/bookmark").status_code == 204
    q = db.scalar(select(Question).where(Question.stem_ja == "readingの問題"))
    q.needs_classification = True
    db.commit()

    s = client.get(f"{API}/bank-summary").json()
    assert s["total_folders"] == 2
    assert s["total_questions"] == 7
    assert s["bookmarked_questions"] == 1
    assert s["needs_classification"] == 1
    assert s["answered_questions"] == 0
    by_id = {x["id"]: x for x in s["folders"]}
    main = by_id[f["id"]]
    assert main["question_count"] == 5 and main["jlpt_level"] == 1
    sec = {x["key"]: x["total"] for x in main["sections"]}
    # Moji-goi = kanji + kosakata, dokkai yang ditandai tidak dihitung di bagiannya
    assert sec == {"mojigoi": 2, "bunpou": 1, "dokkai": 0, "choukai": 1}
    assert main["unclassified_count"] == 1
    assert by_id[empty["id"]]["question_count"] == 0
    assert s["unfiled"]["question_count"] == 2 and s["unfiled"]["id"] is None

    # daftar soal per folder + bagian
    r = client.get(API, params={"folder_id": f["id"], "section": "mojigoi"}).json()
    assert r["total"] == 2
    assert client.get(API, params={"folder_id": f["id"], "section": "mojigoi", "category": "kanji"}).json()["total"] == 1
    assert client.get(API, params={"folder_id": f["id"], "section": "dokkai"}).json()["total"] == 0
    nc = client.get(API, params={"folder_id": f["id"], "needs_classification": "true"}).json()
    assert nc["total"] == 1 and nc["items"][0]["needs_classification"] is True
    assert client.get(API, params={"unfiled": "true"}).json()["total"] == 2
    assert loose["id"] in {i["id"] for i in client.get(API, params={"unfiled": "true"}).json()["items"]}

    # menyimpan soal lewat form menghapus tanda perlu diklasifikasikan
    r = client.put(f"{API}/{q.id}", json=_payload(category="reading", folder_id=f["id"], stem_ja="readingの問題"))
    assert r.status_code == 200, r.text
    assert client.get(f"{API}/bank-summary").json()["needs_classification"] == 0


def test_folder_level_patch_and_delete_guard(client):
    register(client)
    f = _folder(client, "N2 2018")
    r = client.patch(f"/api/v1/media/folders/{f['id']}", json={"jlpt_level": 2})
    assert r.json()["jlpt_level"] == 2
    r = client.patch(f"/api/v1/media/folders/{f['id']}", json={"name": "N2 2018 Desember"})
    assert r.json()["jlpt_level"] == 2  # tidak terhapus kalau tidak dikirim
    r = client.patch(f"/api/v1/media/folders/{f['id']}", json={"jlpt_level": None})
    assert r.json()["jlpt_level"] is None
    assert client.patch(f"/api/v1/media/folders/{f['id']}", json={"jlpt_level": 7}).status_code == 422
    # folder berisi soal tidak bisa dihapus diam-diam
    client.post(API, json=_payload(folder_id=f["id"]))
    assert client.delete(f"/api/v1/media/folders/{f['id']}").status_code == 409
    assert client.get(f"{API}/bank-summary").json()["total_questions"] == 1
