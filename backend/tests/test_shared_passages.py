"""Bacaan bersama 読解 (Shared Passage): satu bacaan disimpan sekali, soal 1..N ditautkan lewat passage_id.

Teks uji di file ini dikarang sendiri (bukan teks soal ujian asli)."""
import uuid

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, ExtractedQuestion, ExtractionJob, Question, ReadingPassage
from app.models.enums import ReviewStatus
from app.services import jlpt_screening as js
from app.services import reading_passages as rp
from tests.conftest import register, register_admin
from tests.test_imports import _upload, no_ai  # noqa: F401
from tests.test_jlpt_screening import PASSAGE, _cand, _unit
from tests.test_local_ocr import _run_rule

API = "/api/v1/imports"
PROMPT = "問題10 次の文章を読んで、後の問いに対する答えとして最もよいものを、1・2・3・4から一つ選びなさい。"
PASSAGE_B = ("　駅前の商店街では、毎週末に小さな市場が開かれている。地元の農家が育てた野菜や手作りのパンが並び、"
             "朝早くから多くの人でにぎわう。\n"
             "　この市場を始めたのは、商店街の店主たちである。客が減り、閉店する店が続いたことに危機感を持った彼らは、"
             "人が集まるきっかけを作ろうと考えた。最初は数軒の店しか参加しなかったが、今では五十を超える店が並ぶ。"
             "市場の日には、普段は通り過ぎるだけの人も足を止め、店主と言葉を交わすようになった。\n"
             "　店主の一人は、売り上げよりも、町の人同士が顔を知り合える場所になったことがうれしいと話す。"
             "買い物は、物を手に入れるだけの行為ではない。人と人をつなぐ役割も持っているのだと、この市場は教えてくれる。"
             "地域の活気は、そうした小さな出会いの積み重ねから生まれるのだろう。")


def _qs(start: int, n: int) -> str:
    return "\n".join(f"{start + i} 筆者の考えとして合うものはどれか{i}。\n1 案A{i}\n2 案B{i}\n3 案C{i}\n4 案D{i}"
                     for i in range(n))


# ------------------------------------------------------------------ screening (tanpa DB)

@pytest.mark.parametrize("n", [2, 3, 4, 5, 7])
def test_question_count_is_dynamic(n):
    lines = PASSAGE.count("\n") + 1
    units = [_unit(0, 1, PROMPT + "\n" + PASSAGE + "\n" + _qs(60, n))]
    cands = [_cand(f"q{i}", 0, 2 + lines + i * 5, 1, "grammar") for i in range(n)]
    res, summary = js.screen(units, cands, level=1)
    [p] = summary["passages"]
    assert p["question_ids"] == [f"q{i}" for i in range(n)]
    assert [res[f"q{i}"].passage_order for i in range(n)] == list(range(1, n + 1))


def test_passage_across_page_break_is_one_passage():
    paras = PASSAGE.split("\n")
    units = [_unit(0, 8, PROMPT + "\n" + "\n".join(paras[:2])),
             _unit(1, 9, paras[2] + "\n" + _qs(62, 4))]
    cands = [_cand(f"q{i}", 1, 2 + i * 5, 9, "grammar") for i in range(4)]
    res, summary = js.screen(units, cands, level=1)
    [p] = summary["passages"]                       # bukan dua bacaan terpotong
    assert p["pages"] == [8, 9] and p["page"] == 8 and p["page_end"] == 9
    assert paras[0].strip()[:10] in p["text"] and paras[2].strip()[:10] in p["text"]
    assert len(p["refs"]) == 2 and {r["page"] for r in p["refs"]} == {8, 9}
    assert {res[f"q{i}"].passage_id for i in range(4)} == {p["id"]}
    assert "passage_boundary_uncertain" not in p["flags"]


def test_two_passages_in_one_document_stay_separate():
    a_lines = PASSAGE.count("\n") + 1
    units = [_unit(0, 1, PROMPT + "\n" + PASSAGE + "\n" + _qs(60, 3)),
             _unit(1, 2, PASSAGE_B + "\n" + _qs(63, 2))]
    b_lines = PASSAGE_B.count("\n") + 1
    cands = [_cand(f"a{i}", 0, 2 + a_lines + i * 5, 1, "grammar") for i in range(3)] + \
            [_cand(f"b{i}", 1, 1 + b_lines + i * 5, 2, "grammar") for i in range(2)]
    res, summary = js.screen(units, cands, level=1)
    assert [len(p["question_ids"]) for p in summary["passages"]] == [3, 2]
    assert res["a0"].passage_id != res["b0"].passage_id
    assert not any("possible_duplicate_passage" in p["flags"] for p in summary["passages"])


def test_duplicate_ocr_passage_is_flagged_not_merged():
    lines = PASSAGE.count("\n") + 1
    units = [_unit(0, 1, PROMPT + "\n" + PASSAGE + "\n" + _qs(60, 2)),
             _unit(1, 2, PASSAGE.replace("近年", "近午") + "\n" + _qs(62, 2))]   # salinan OCR dengan 1 salah baca
    cands = [_cand("a0", 0, 2 + lines, 1, "grammar"), _cand("a1", 0, 7 + lines, 1, "grammar"),
             _cand("b0", 1, 1 + lines, 2, "grammar"), _cand("b1", 1, 6 + lines, 2, "grammar")]
    _, summary = js.screen(units, cands, level=1)
    assert len(summary["passages"]) == 2
    assert all("possible_duplicate_passage" in p["flags"] for p in summary["passages"])


def test_reading_question_without_passage_is_flagged():
    units = [_unit(0, 1, PROMPT + "\n" + _qs(60, 1))]
    res, summary = js.screen(units, [_cand("q", 0, 2, 1, "grammar")], level=1)
    assert summary["passages"] == []
    assert res["q"].passage_id is None and any(f["code"] == "question_without_passage" for f in res["q"].flags)


def test_failed_neighbour_page_marks_passage_incomplete():
    lines = PASSAGE.count("\n") + 1
    units = [_unit(0, 3, "", status="failed"), _unit(1, 4, PROMPT + "\n" + PASSAGE + "\n" + _qs(60, 2))]
    cands = [_cand("q0", 1, 2 + lines, 4, "grammar"), _cand("q1", 1, 7 + lines, 4, "grammar")]
    _, summary = js.screen(units, cands, level=1)
    assert "passage_text_incomplete" in summary["passages"][0]["flags"]


# ------------------------------------------------------------------ alur penuh: DB + API

def _reading_job(client, n=4, extra=""):
    text = PROMPT + "\n" + PASSAGE + "\n" + _qs(60, n) + extra
    doc = _upload(client, name=f"dokkai-{uuid.uuid4().hex[:6]}.txt", data=text.encode()).json()
    return _run_rule(client, doc["id"]), doc


def _confirm_keys(client, cands):
    for c in cands:
        body = {**c["data"], "correct_position": 1, "answer_confirmed": True}
        assert client.patch(f"{API}/candidates/{c['id']}", json=body).status_code == 200


def test_grouped_review_flow_and_publish_guard(client, no_ai, db):
    register_admin(client)
    job, doc = _reading_job(client, n=4)
    listing = client.get(f"{API}/jobs/{job['id']}/passages").json()
    assert listing["total"] == 1 and listing["needs_review"] == 1
    [row] = listing["items"]
    assert row["question_count"] == 4 and [q["question_order"] for q in row["questions"]] == [1, 2, 3, 4]
    assert [q["number"] for q in row["questions"]] == ["60", "61", "62", "63"]
    pid = row["record_id"]

    detail = client.get(f"{API}/passages/{pid}").json()
    assert detail["passage"]["text"].count("近年") == 1 and len(detail["questions"]) == 4
    # teks bacaan disimpan sekali: tidak ada di meta job maupun di tiap kandidat
    jrow = db.get(ExtractionJob, uuid.UUID(job["id"]))
    assert all("text" not in p for p in jrow.meta["screening"]["passages"])
    assert all(not (c.detected or {}).get("passage_ja") for c in db.scalars(select(ExtractedQuestion)))
    assert db.scalar(select(func.count()).select_from(ReadingPassage)) == 1

    ids = [q["id"] for q in detail["questions"]]
    _confirm_keys(client, detail["questions"])
    blocked = client.post(f"{API}/candidates/approve", json={"ids": ids}).json()
    assert blocked["approved"] == 0 and all("belum ditandai sudah direview" in s["reason"] for s in blocked["skipped"])

    edited = PASSAGE.replace("近年", "最近")
    r = client.patch(f"{API}/passages/{pid}", json={"text": edited, "review_status": "reviewed"})
    assert r.status_code == 200 and r.json()["passage"]["review_status"] == "reviewed"
    out = client.post(f"{API}/candidates/approve", json={"ids": ids}).json()
    assert out["approved"] == 4

    qs = list(db.scalars(select(Question).order_by(Question.question_order)))
    assert {q.passage_id for q in qs} == {uuid.UUID(pid)} and all(q.passage_ja is None for q in qs)
    assert [q.question_order for q in qs] == [1, 2, 3, 4] and [q.source_question_number for q in qs] == ["60", "61", "62", "63"]
    d = client.get(f"/api/v1/questions/{qs[2].id}").json()
    assert d["passage_ja"].startswith("　最近") and d["shared_passage"]["question_count"] == 4
    assert d["shared_passage"]["question_order"] == 3

    # edit bacaan sekali -> semua soal melihat perubahan; edit satu soal tidak menyentuh soal lain
    client.patch(f"{API}/passages/{pid}", json={"text": edited.replace("最近", "いま")})
    for q in qs:
        assert client.get(f"/api/v1/questions/{q.id}").json()["passage_ja"].startswith("　いま")
    q0 = client.get(f"/api/v1/questions/{qs[0].id}").json()
    body = {"category": q0["category"], "question_type": q0["question_type"], "prompt_ja": q0["prompt_ja"],
            "stem_ja": "変更した問い", "target_text": None, "passage_ja": "上書きしようとした文",
            "options": [{"text_ja": o["text_ja"]} for o in q0["options"]], "correct_position": 1, "difficulty": 3}
    assert client.put(f"/api/v1/questions/{qs[0].id}", json=body).status_code == 200
    assert client.get(f"/api/v1/questions/{qs[1].id}").json()["stem_ja"] != "変更した問い"
    after = client.get(f"/api/v1/questions/{qs[0].id}").json()
    assert after["passage_ja"].startswith("　いま")   # bacaan bersama tidak ditimpa dari form soal

    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.entity_type == "reading_passage")))
    assert "passage.updated" in actions

    # publish gate Content Studio: soal tersimpan wajib memakai bacaan yang sudah direview
    cs = "/api/v1/content-studio"
    mid = client.get(f"{cs}/by-file/document/{doc['id']}").json()["id"]
    gate = lambda: next(x for x in client.get(f"{cs}/items/{mid}").json()["checklist"]  # noqa: E731
                        if x["id"] == "shared_passages")
    assert gate()["ok"] is True
    client.patch(f"{API}/passages/{pid}", json={"review_status": "needs_review"})
    assert gate()["ok"] is False and gate()["blocking"] is True


def test_link_unlink_reorder_split_merge_are_validated_and_audited(client, no_ai, db):
    register_admin(client)
    job, _ = _reading_job(client, n=5)
    pid = client.get(f"{API}/jobs/{job['id']}/passages").json()["items"][0]["record_id"]
    qs = [q["id"] for q in client.get(f"{API}/passages/{pid}").json()["questions"]]

    # reorder wajib berisi semua soal tepat sekali
    assert client.post(f"{API}/passages/{pid}/reorder", json={"candidate_ids": qs[:2]}).status_code == 422
    new_order = list(reversed(qs))
    out = client.post(f"{API}/passages/{pid}/reorder", json={"candidate_ids": new_order}).json()
    assert [q["id"] for q in out["questions"]] == new_order

    # split tanpa konfirmasi ditolak; dengan konfirmasi memotong teks dan memindahkan soal
    assert client.post(f"{API}/passages/{pid}/split", json={"candidate_ids": qs[3:]}).status_code == 422
    cut = PASSAGE.index("\n") + 1
    new = client.post(f"{API}/passages/{pid}/split",
                      json={"candidate_ids": qs[3:], "split_at": cut, "confirm": True}).json()
    assert len(new["questions"]) == 2 and new["passage"]["review_flags"] == ["passage_boundary_uncertain"]
    old = client.get(f"{API}/passages/{pid}").json()
    assert len(old["questions"]) == 3 and len(old["passage"]["text"]) < len(PASSAGE)
    assert [q["question_order"] for q in old["questions"]] == [1, 2, 3]

    # unlink + link kembali
    nid = new["passage"]["record_id"]
    client.post(f"{API}/passages/{nid}/unlink", json={"candidate_ids": [qs[3]]})
    assert len(client.get(f"{API}/passages/{nid}").json()["questions"]) == 1
    client.post(f"{API}/passages/{pid}/link", json={"candidate_ids": [qs[3]]})
    assert len(client.get(f"{API}/passages/{pid}").json()["questions"]) == 4

    # merge: semua soal ke bacaan pertama, bacaan kedua soft delete
    assert client.post(f"{API}/passages/merge", json={"passage_ids": [pid, nid]}).status_code == 422
    merged = client.post(f"{API}/passages/merge", json={"passage_ids": [pid, nid], "confirm": True}).json()
    assert len(merged["questions"]) == 5 and [q["question_order"] for q in merged["questions"]] == [1, 2, 3, 4, 5]
    assert db.get(ReadingPassage, uuid.UUID(nid)).deleted_at is not None
    assert client.get(f"{API}/passages/{nid}").status_code == 404

    # tautan admin bertahan setelah screening ulang (idempotent), teks yang diedit tidak ditimpa
    client.patch(f"{API}/passages/{pid}", json={"text": "管理者が直したテキスト。" * 20})
    before = client.get(f"{API}/passages/{pid}").json()
    assert client.post(f"{API}/jobs/{job['id']}/rescreen").status_code == 200
    assert client.post(f"{API}/jobs/{job['id']}/rescreen").status_code == 200
    again = client.get(f"{API}/passages/{pid}").json()
    assert [q["id"] for q in again["questions"]] == [q["id"] for q in before["questions"]]
    assert again["passage"]["text"] == before["passage"]["text"]

    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.entity_type == "reading_passage")))
    assert {"passage.reordered", "passage.split", "passage.unlinked", "passage.linked", "passage.merged"} <= actions


def test_cross_job_link_is_rejected_and_endpoints_are_admin_only(client, no_ai, db):
    register_admin(client)
    job1, _ = _reading_job(client, n=2)
    job2, _ = _reading_job(client, n=2, extra="\n")
    p1 = client.get(f"{API}/jobs/{job1['id']}/passages").json()["items"][0]["record_id"]
    c2 = client.get(f"{API}/jobs/{job2['id']}/candidates").json()["items"][0]["id"]
    r = client.post(f"{API}/passages/{p1}/link", json={"candidate_ids": [c2]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "incompatible_link"

    client.post("/api/v1/auth/logout")
    register(client, email="learner@example.com")
    assert client.get(f"{API}/passages/{p1}").status_code == 403
    assert client.patch(f"{API}/passages/{p1}", json={"review_status": "reviewed"}).status_code == 403
    assert client.get(f"{API}/jobs/{job1['id']}/passages").status_code == 403


def test_ai_copies_of_one_passage_become_one_record(client, no_ai, db):
    register_admin(client)
    job, doc = _reading_job(client, n=1)
    jrow = db.get(ExtractionJob, uuid.UUID(job["id"]))
    for c in db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == jrow.id)):
        db.delete(c)
    db.flush()
    base = {"category": "reading", "question_type": "comprehension", "options": ["a", "b", "c", "d"], "answer": {}}
    partial_b = PASSAGE_B.rsplit("\n", 1)[0]          # bacaan B tanpa paragraf terakhir: mirip, tidak identik
    texts = [PASSAGE, PASSAGE, PASSAGE, PASSAGE_B, partial_b]
    for i, t in enumerate(texts):
        db.add(ExtractedQuestion(job_id=jrow.id, sequence_no=i + 1, page_number=1 + i // 3, source_excerpt="x",
                                 detected={**base, "stem_ja": f"問{i}", "number": str(70 + i), "passage_ja": t}))
    db.flush()
    rows = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == jrow.id)
                           .order_by(ExtractedQuestion.sequence_no)))
    from app.models import Document
    n = rp.dedupe_ai_passages(db, jrow, db.get(Document, jrow.document_id), rows, 1)
    db.commit()
    assert n == 3   # PASSAGE x3 -> 1, PASSAGE_B -> 1, versi terpotong -> terpisah (ambigu)
    recs = list(db.scalars(select(ReadingPassage).where(ReadingPassage.origin == "ai_dedupe")
                           .order_by(ReadingPassage.passage_order)))
    assert [len(r.source_refs) for r in recs] == [3, 1, 1]
    assert "possible_duplicate_passage" in recs[1].review_flags and "possible_duplicate_passage" in recs[2].review_flags
    assert len({c.passage_id for c in rows[:3]}) == 1 and [c.question_order for c in rows[:3]] == [1, 2, 3]


@pytest.fixture
def legacy_questions(client, no_ai, db):
    register_admin(client)
    doc = _upload(client, name="lama.txt", data="問題1 テスト".encode()).json()

    def mk(stem, passage, page):
        body = {"category": "reading", "question_type": "comprehension", "prompt_ja": None, "stem_ja": stem,
                "target_text": None, "passage_ja": passage, "options": [{"text_ja": x} for x in "abcd"],
                "correct_position": 1, "difficulty": 3}
        r = client.post("/api/v1/questions", json=body)
        assert r.status_code == 201, r.text
        q = db.get(Question, uuid.UUID(r.json()["id"]))
        q.source_document_id, q.source_page = uuid.UUID(doc["id"]), page
        db.commit()
        return q.id
    ids = [mk("問1", PASSAGE, 5), mk("問2", PASSAGE, 5), mk("問3", PASSAGE, 6),
           mk("問4", PASSAGE_B, 7), mk("問5", PASSAGE_B.rsplit("\n", 1)[0], 7), mk("問6", "短い", 8)]
    return ids


def test_backfill_groups_only_strong_duplicates(legacy_questions, db):
    rep = rp.backfill(db)
    db.rollback()                                           # dry-run: tidak ada yang tersimpan
    assert rep["groups"] == 1 and rep["questions_linked"] == 3 and rep["duplicate_copies"] == 2
    assert len(rep["ambiguous"]) == 1 and rep["ambiguous"][0]["reason"] == "possible_duplicate_passage"
    assert db.scalar(select(func.count()).select_from(ReadingPassage)) == 0

    rep = rp.backfill(db)
    db.commit()
    [rec] = db.scalars(select(ReadingPassage).where(ReadingPassage.origin == "legacy_backfill")).all()
    linked = list(db.scalars(select(Question).where(Question.passage_id == rec.id).order_by(Question.question_order)))
    assert len(linked) == 3 and all(q.passage_ja.strip() == PASSAGE.strip() for q in linked)   # snapshot tetap utuh
    assert rec.review_status == "reviewed" and (rec.page_start, rec.page_end) == (5, 6)
    assert rp.backfill(db)["groups"] == 0                    # idempotent
    db.commit()

    out = rp.rollback_backfill(db)
    db.commit()
    assert out == {"passages_removed": 1, "questions_unlinked": 3}
    assert db.scalar(select(func.count()).select_from(Question).where(Question.passage_id.is_not(None))) == 0


def test_pending_candidates_of_rejected_review_status_untouched_on_rescreen(client, no_ai, db):
    register_admin(client)
    job, _ = _reading_job(client, n=3)
    cands = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    client.post(f"{API}/candidates/reject", json={"ids": [cands[0]["id"]]})
    pid_before = db.get(ExtractedQuestion, uuid.UUID(cands[0]["id"])).passage_id
    client.post(f"{API}/jobs/{job['id']}/rescreen")
    db.expire_all()
    c0 = db.get(ExtractedQuestion, uuid.UUID(cands[0]["id"]))
    assert c0.review_status == ReviewStatus.REJECTED and c0.passage_id == pid_before


def test_backfill_orders_by_printed_number_not_save_order(client, no_ai, db):
    register_admin(client)
    doc = _upload(client, name="lama2.txt", data="問題1 テスト".encode()).json()
    ids = []
    for no in ("63", "61", "62"):                       # disimpan tidak berurutan
        body = {"category": "reading", "question_type": "comprehension", "prompt_ja": None, "stem_ja": f"問{no}",
                "target_text": None, "passage_ja": PASSAGE, "options": [{"text_ja": x} for x in "abcd"],
                "correct_position": 1, "difficulty": 3}
        q = db.get(Question, uuid.UUID(client.post("/api/v1/questions", json=body).json()["id"]))
        q.source_document_id, q.source_page, q.source_question_number = uuid.UUID(doc["id"]), 4, no
        db.commit()
        ids.append(q.id)
    rp.backfill(db)
    db.commit()
    linked = list(db.scalars(select(Question).where(Question.passage_id.is_not(None)).order_by(Question.question_order)))
    assert [q.source_question_number for q in linked] == ["61", "62", "63"]
