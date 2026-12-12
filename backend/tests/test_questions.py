from sqlalchemy import select

from app.models import GrammarPattern, Question, QuestionOption, User
from app.models.enums import AnswerOrigin, Category, ContentOrigin, SourceType, VerificationStatus
from tests.conftest import register

API = "/api/v1/questions"


def _payload(**kw):
    base = {
        "category": "grammar",
        "question_type": "fill_blank",
        "prompt_ja": "次の文の（　　）に入れるのに最もよいものを選びなさい。",
        "stem_ja": "春（　　）、まだ寒い日が続いている。",
        "options": [{"text_ja": "とはいえ"}, {"text_ja": "どころか"}, {"text_ja": "からには"}, {"text_ja": "あげく"}],
        "correct_position": 1,
        "difficulty": 3,
        "reading": "はる（　　）、まださむいひがつづいている。",
        "translation_id": "Meskipun sudah musim semi, hari dingin masih berlanjut.",
        "explanation": "とはいえ menyatakan konsesi.",
        "tags": ["konsesi", "Bab 1", "konsesi"],
    }
    base.update(kw)
    return base


def _system_question(db, stem="システムの問題"):
    q = Question(owner_id=None, category=Category.KANJI, stem_ja=stem, difficulty=2, source_type=SourceType.SEED,
                 answer_origin=AnswerOrigin.USER_VERIFIED, verification_status=VerificationStatus.NEEDS_REVIEW)
    q.options = [QuestionOption(position=i, text_ja=f"選択{i}", is_correct=(i == 2)) for i in range(1, 5)]
    db.add(q)
    db.commit()
    return q


def test_requires_login(client):
    assert client.get(API).status_code == 401


def test_create_and_detail(client):
    register(client)
    r = client.post(API, json=_payload())
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["code"].startswith("Q-")
    assert d["is_own"] is True
    assert d["answer_origin"] == "user_verified"
    assert [o["is_correct"] for o in d["options"]] == [True, False, False, False]
    assert d["translation_id"].startswith("Meskipun")
    assert d["reading"].startswith("はる")
    assert sorted(d["tags"]) == ["Bab 1", "konsesi"]
    # pengayaan manual tersimpan terpisah dengan origin=user
    assert {e["origin"] for e in d["explanations"]} == {"user"}
    assert client.get(f"{API}/{d['id']}").json()["id"] == d["id"]


def test_validation_errors(client):
    register(client)
    assert client.post(API, json=_payload(options=[{"text_ja": "a"}])).status_code == 422
    assert client.post(API, json=_payload(correct_position=9)).status_code == 422
    dup = _payload(options=[{"text_ja": "a"}, {"text_ja": "a"}])
    assert client.post(API, json=dup).status_code == 422
    assert client.post(API, json=_payload(stem_ja="   ")).status_code == 422
    # Tanpa kunci jawaban tidak boleh langsung "verified"
    assert client.post(API, json=_payload(correct_position=None, verification_status="verified")).status_code == 422


def test_without_answer_key_marked_unknown(client):
    register(client)
    d = client.post(API, json=_payload(correct_position=None)).json()
    assert d["answer_origin"] == "unknown"
    assert d["verification_status"] == "needs_review"
    assert not any(o["is_correct"] for o in d["options"])


def test_update_creates_revision_and_history(client):
    register(client)
    d = client.post(API, json=_payload()).json()
    r = client.put(f"{API}/{d['id']}", json=_payload(stem_ja="夏（　　）、涼しい日もある。", correct_position=2,
                                                      change_note="perbaiki"))
    assert r.status_code == 200, r.text
    u = r.json()
    assert u["stem_ja"].startswith("夏")
    assert [o["is_correct"] for o in u["options"]] == [False, True, False, False]
    h = client.get(f"{API}/{d['id']}/history").json()
    assert [rv["revision_no"] for rv in h["revisions"]] == [2, 1]
    assert h["revisions"][0]["change_note"] == "perbaiki"
    assert h["revisions"][1]["snapshot"]["stem_ja"].startswith("春")


def test_cannot_touch_other_users_question(client, db):
    register(client)
    d = client.post(API, json=_payload()).json()
    client.post("/api/v1/auth/logout")
    register(client, email="b@example.com")
    assert client.get(f"{API}/{d['id']}").status_code == 404
    assert client.put(f"{API}/{d['id']}", json=_payload()).status_code == 404
    assert client.delete(f"{API}/{d['id']}").status_code == 404
    assert client.put(f"{API}/{d['id']}/bookmark").status_code == 404
    assert client.get(API).json()["total"] == 0


def test_system_question_read_only_but_duplicable(client, db):
    sq = _system_question(db)
    register(client)
    assert client.get(f"{API}/{sq.id}").json()["is_own"] is False
    r = client.put(f"{API}/{sq.id}", json=_payload())
    assert r.status_code == 403 and r.json()["error"]["code"] == "read_only"
    assert client.delete(f"{API}/{sq.id}").status_code == 403
    dup = client.post(f"{API}/{sq.id}/duplicate")
    assert dup.status_code == 201
    dd = dup.json()
    assert dd["is_own"] and dd["id"] != str(sq.id) and dd["stem_ja"] == sq.stem_ja
    assert [o["is_correct"] for o in dd["options"]] == [False, True, False, False]
    assert dd["source_type"] == "manual"


def test_soft_delete_hides_question(client, db):
    register(client)
    d = client.post(API, json=_payload()).json()
    assert client.delete(f"{API}/{d['id']}").status_code == 204
    assert client.get(f"{API}/{d['id']}").status_code == 404
    assert client.get(API).json()["total"] == 0
    assert db.get(Question, d["id"]).deleted_at is not None


def test_search_and_filters(client, db):
    g = GrammarPattern(pattern="～とはいえ", reading="とはいえ", meaning_id="meskipun", formation="x", jlpt_level=1,
                       origin=ContentOrigin.USER)
    db.add(g)
    db.commit()
    register(client)
    a = client.post(API, json=_payload(grammar_ids=[str(g.id)], difficulty=4)).json()
    client.post(API, json=_payload(category="kanji", stem_ja="信念を貫いた。", tags=["kanji-bab2"],
                                   translation_id="Dia teguh pada keyakinannya", difficulty=2))
    assert client.get(API, params={"q": "貫"}).json()["total"] == 1
    assert client.get(API, params={"q": "keyakinan"}).json()["total"] == 1  # cari lewat terjemahan
    assert client.get(API, params={"q": "どころか"}).json()["total"] == 2  # cari lewat pilihan jawaban
    assert client.get(API, params={"q": a["code"]}).json()["total"] == 1
    assert client.get(API, params={"q": "100%"}).json()["total"] == 0  # wildcard di-escape
    assert client.get(API, params={"category": "kanji"}).json()["total"] == 1
    assert client.get(API, params={"grammar_id": str(g.id)}).json()["items"][0]["id"] == a["id"]
    assert client.get(API, params=[("difficulty", 4), ("difficulty", 5)]).json()["total"] == 1
    assert client.get(API, params={"tag": "KANJI-bab2"}).json()["total"] == 1
    assert client.get(API, params={"ownership": "system"}).json()["total"] == 0
    assert client.get(API, params={"sort": "difficulty_asc"}).json()["items"][0]["difficulty"] == 2
    page = client.get(API, params={"page_size": 1, "page": 2}).json()
    assert page["total"] == 2 and len(page["items"]) == 1


def test_bookmark_and_notes(client):
    register(client)
    d = client.post(API, json=_payload()).json()
    assert client.put(f"{API}/{d['id']}/bookmark").status_code == 204
    assert client.put(f"{API}/{d['id']}/bookmark").status_code == 204  # idempoten
    lst = client.get(API, params={"bookmarked": True}).json()
    assert lst["total"] == 1 and lst["items"][0]["is_bookmarked"]
    n = client.post(f"{API}/{d['id']}/notes", json={"body": "Ingat: とはいえ bisa di awal kalimat"}).json()
    assert client.get(f"{API}/{d['id']}").json()["notes"][0]["id"] == n["id"]
    assert client.patch(f"/api/v1/notes/{n['id']}", json={"body": "ubah"}).json()["body"] == "ubah"
    assert client.delete(f"/api/v1/notes/{n['id']}").status_code == 204
    assert client.delete(f"{API}/{d['id']}/bookmark").status_code == 204
    assert client.get(API, params={"bookmarked": True}).json()["total"] == 0


def test_verification_flow(client):
    register(client)
    d = client.post(API, json=_payload(correct_position=None)).json()
    r = client.post(f"{API}/{d['id']}/verification", json={"verification_status": "verified"})
    assert r.status_code == 422
    r = client.post(f"{API}/{d['id']}/verification", json={"verification_status": "verified", "correct_position": 3})
    assert r.status_code == 200
    assert r.json()["answer_origin"] == "user_verified"
    assert r.json()["verification_status"] == "verified"


def test_facets_and_tags(client, db):
    register(client)
    client.post(API, json=_payload(tags=["a", "b"]))
    f = client.get(f"{API}/facets").json()
    assert [t["name"] for t in f["tags"]] == ["a", "b"]
    assert all(t["question_count"] == 1 for t in f["tags"])
    # tag milik user lain tidak bocor
    other = User(email="x@example.com", password_hash="x", display_name="x")
    db.add(other)
    db.commit()
    assert len(db.scalars(select(GrammarPattern)).all()) == len(f["grammar"])
