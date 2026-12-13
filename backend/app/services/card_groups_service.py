"""Kelompok kosakata dan kanji untuk halaman Kosakata & Kanji.

Dua sumber:
1. Import: kelompok 100 kosakata per level dari set Master Kotoba (tabel vocab_sets, data Waller/JMdict) dan
   kelompok 100 kanji per level dari referensi KANJIDIC2 (level perkiraan, urut frekuensi). Tidak ada tabel baru:
   kelompok kanji dihitung dari data referensi, jadi nomornya stabil selama data referensi sama.
2. Favorit: kata/kanji yang disimpan dari Question Bank atau latihan (lihat collection_service.quick_save).

Item yang sudah ada di koleksi tidak diduplikasi. Hasil import melaporkan jumlah baru (保存済み) dan yang sudah ada (言葉あり).
"""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import StudyCard, User, Vocabulary
from app.models.content import VocabSet
from app.models.enums import ContentOrigin, StudyCardKind
from app.schemas.study_cards import CardGroup, CardGroupList, GroupImportIn, GroupImportOut
from app.services import kanji_ref, vocab_service

GROUP_SIZE = 100


def kanji_groups(level: int) -> list[list[str]]:
    chars = sorted(kanji_ref.chars_at_level(level), key=lambda c: (kanji_ref.get(c).get("f") or 9999, c))
    return [chars[i:i + GROUP_SIZE] for i in range(0, len(chars), GROUP_SIZE)]


def _owned_kanji(db: Session, user: User) -> set[str]:
    return set(db.scalars(select(StudyCard.term).where(StudyCard.user_id == user.id,
                                                       StudyCard.kind == StudyCardKind.KANJI)))


def list_groups(db: Session, user: User, kind: str, level: int) -> CardGroupList:
    if kind == "kanji":
        owned = _owned_kanji(db, user)
        items = [CardGroup(kind="kanji", level=level, number=i + 1, title=f"Kanji {i + 1}", size=len(g),
                           collected=sum(1 for c in g if c in owned), preview="".join(g[:8]))
                 for i, g in enumerate(kanji_groups(level))]
        return CardGroupList(items=items, source=kanji_ref.ATTRIBUTION)
    sets = vocab_service.list_sets(db, user, level, personal=False).items
    previews = {}
    for s in sets:
        previews[s.id] = "、".join(db.scalars(select(Vocabulary.lemma).where(Vocabulary.set_id == s.id)
                                              .order_by(Vocabulary.id).limit(4)))
    items = [CardGroup(kind="vocabulary", level=level, number=s.number, title=f"Kosakata {s.number}", size=s.word_count,
                       collected=s.collected, set_id=s.id, preview=previews[s.id]) for s in sets]
    from app.services import vocab_ref
    return CardGroupList(items=items, source=vocab_ref.ATTRIBUTION)


def import_group(db: Session, user: User, body: GroupImportIn) -> GroupImportOut:
    created = existing = 0
    if body.kind == "kanji":
        groups = kanji_groups(body.level)
        if not 1 <= body.number <= len(groups):
            raise HTTPException(404, detail={"code": "group_not_found", "message": "Kelompok kanji tidak ditemukan."})
        owned = _owned_kanji(db, user)
        for ch in groups[body.number - 1]:
            if ch in owned:
                existing += 1
                continue
            ref = kanji_ref.get(ch) or {}
            kata = "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c for c in "、".join(ref.get("on", [])))
            db.add(StudyCard(user_id=user.id, kind=StudyCardKind.KANJI, term=ch, reading="", meaning_id="",
                             origin=ContentOrigin.SOURCE,
                             details={"onyomi": [x for x in kata.split("、") if x], "kunyomi": list(ref.get("kun", [])),
                                      "meaning_en": ", ".join(ref.get("en", [])[:3]),
                                      "words": [f"{w[0]}({w[1]})" for w in ref.get("w", [])[:6]],
                                      "group": {"level": body.level, "number": body.number}}))
            created += 1
        db.flush()
        return GroupImportOut(created=created, existing=existing)

    s = db.scalar(select(VocabSet).where(VocabSet.owner_id.is_(None), VocabSet.level == body.level,
                                         VocabSet.number == body.number))
    if s is None:
        raise HTTPException(404, detail={"code": "group_not_found", "message": "Kelompok kosakata tidak ditemukan."})
    for vid in db.scalars(select(Vocabulary.id).where(Vocabulary.set_id == s.id).order_by(Vocabulary.id)):
        _, new = vocab_service.collect(db, user, vid)
        created += int(new)
        existing += int(not new)
    return GroupImportOut(created=created, existing=existing)

