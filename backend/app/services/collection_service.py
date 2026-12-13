"""Koleksi kanji dan kosakata terpusat dari seleksi teks di seluruh aplikasi.

Alur: identifikasi seleksi (analisis morfologi + kamus terbuka, tanpa AI) -> preview (data kamus + cek duplikat)
-> pengayaan AI (opsional, berlabel perlu dicek) -> simpan ke study_cards + konteks di collection_contexts.

Tidak ada tabel library terpisah: Kanji Library dan Kosakata Library sudah membaca study_cards, jadi entri yang
disimpan langsung muncul di sana. Data kamus, isi AI, dan isi user dipisah lewat details.field_origin.
"""
import re
import uuid

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import CollectionContext, Document, StudyCard, User
from app.models.enums import ContentOrigin, StudyCardKind
from app.schemas.collection import (
    CardCollection, ContextIn, ContextOut, DictionaryInfo, Duplicate, EnrichIn, EnrichOut, IdentifyOut, KanjiChip,
    PreviewIn, PreviewOut, QuickSaveIn, QuickSaveOut, Radical, RecentItem, RecentList, SaveIn, SaveOut,
)
from app.services import furigana, kanji_ref, question_service, study_card_service, vocab_ref
from app.services.romaji import to_romaji

KANJI_RE = re.compile(r"[々〆一-鿿㐀-䶿豈-﫿]")
JP_RE = re.compile(r"[぀-ヿ々〆一-鿿㐀-䶿豈-﫿ｦ-ﾟ]")
EDGE = "　 \t\r\n、。，．,.・「」『』（）()［］[]【】〈〉《》！？!?：:；;…‥〜～\"'“”‘’"
FUNC_POS = {"助詞", "助動詞", "補助記号", "空白", "記号"}
SUDACHI_POS = {"名詞": "noun", "動詞": "verb", "形容詞": "i-adj", "形状詞": "na-adj", "副詞": "adverb",
               "連体詞": "pre-noun", "接続詞": "conjunction", "感動詞": "interjection", "代名詞": "pronoun",
               "接尾辞": "suffix", "接頭辞": "prefix"}
LIB_URL = {"vocabulary": "/library/vocabulary?tab=my&q={term}", "kanji": "/library/kanji/{term}"}


def _clean(text: str) -> str:
    return text.strip().strip(EDGE).strip()


def _sudachi_reading(text: str) -> str:
    try:
        return furigana.reading_of(text)
    except Exception:  # noqa: BLE001 - analisis gagal tidak boleh menggagalkan koleksi
        return ""


def _morphemes(text: str) -> list[dict]:
    try:
        return furigana.morphemes(text)
    except Exception:  # noqa: BLE001
        return []


# ------------------------------------------------------------------ identifikasi

def identify(text: str, context: str | None = None) -> IdentifyOut:
    t = _clean(text)
    if not t:
        raise HTTPException(422, detail={"code": "empty_selection", "message": "Seleksi kosong."})
    kanji_chars = list(dict.fromkeys(KANJI_RE.findall(t)))
    chips = [KanjiChip(character=c, meaning_en=", ".join((kanji_ref.get(c) or {}).get("en", [])[:3]) or None,
                       jlpt=(kanji_ref.get(c) or {}).get("j"), in_reference=kanji_ref.get(c) is not None)
             for c in kanji_chars[:12]]
    options = ["vocabulary"] + (["kanji"] if kanji_chars else [])

    def out(sel, rec, confident, lemma, reading, pos, in_dict, reason):
        return IdentifyOut(text=t, selection_type=sel, recommended=rec, options=options if rec else [],
                           confident=confident, lemma=lemma, reading=reading, pos=pos,
                           pos_label=vocab_ref.POS_LABEL.get(pos) if pos else None, in_dictionary=in_dict,
                           kanji=chips, reason_id=reason)

    if not JP_RE.search(t):
        return out("unknown", None, False, t, "", None, False, "Seleksi tidak berisi huruf Jepang.")

    if len(t) == 1 and kanji_chars:
        ref = kanji_ref.get(t)
        return out("kanji", "kanji", True, t, "", None, ref is not None,
                   f"{t} adalah satu karakter kanji, jadi disarankan ke Kanji Library. "
                   "Kamu tetap bisa menyimpannya sebagai kosakata bila memang dipakai sebagai kata.")

    sudachi_reading = _sudachi_reading(t)
    hit = vocab_ref.best(t, sudachi_reading) or vocab_ref.best(t)
    ms = _morphemes(t)
    content = [m for m in ms if m["pos"] not in FUNC_POS]

    if hit:
        pos = hit["p"][0] if hit["p"] else None
        reading = sudachi_reading if sudachi_reading in hit["r"] else hit["r"][0]
        if pos == "expression":
            sel = "expression"
        elif len(kanji_chars) >= 2 and pos in ("noun", "suru-verb", "no-adj", "na-adj"):
            sel = "compound"
        elif not kanji_chars:
            sel = "kana"
        else:
            sel = "word"
        label = {"expression": "ungkapan", "compound": "kata majemuk", "kana": "kata", "word": "kata"}[sel]
        reason = f"{t} ada di kamus sebagai {label} ({vocab_ref.POS_LABEL.get(pos, 'kata')}), jadi disarankan ke Kosakata Library."
        if kanji_chars:
            reason += f" Kanji di dalamnya ({'、'.join(kanji_chars)}) bisa disimpan terpisah ke Kanji Library."
        return out(sel, "vocabulary", True, t, reading, pos, True, reason)

    if len(content) == 1:
        m = content[0]
        lemma = m["lemma"]
        lemma_reading = _sudachi_reading(lemma)
        lhit = vocab_ref.best(lemma, lemma_reading) or vocab_ref.best(lemma)
        pos = (lhit["p"][0] if lhit and lhit["p"] else None) or SUDACHI_POS.get(m["pos"])
        reading = (lemma_reading if lhit and lemma_reading in lhit["r"] else lhit["r"][0]) if lhit else lemma_reading
        inflected = lemma != t
        reason = (f"{t} adalah bentuk berubah dari {lemma} ({vocab_ref.POS_LABEL.get(pos, 'kata')}). "
                  f"Disimpan dengan bentuk kamus {lemma}, bentuk yang kamu temukan tetap dicatat di konteks."
                  if inflected else f"{t} dikenali sebagai kata ({vocab_ref.POS_LABEL.get(pos, 'kata')}).")
        if not lhit:
            reason += " Kata ini tidak ada di kamus terbuka, jadi bacaan dan arti perlu kamu cek."
        return out("inflected" if inflected else "word", "vocabulary", bool(lhit), lemma, reading, pos, bool(lhit), reason)

    return out("phrase", "vocabulary", False, t, sudachi_reading, "expression", False,
               f"{t} terdiri dari beberapa kata. Bisa disimpan sebagai ungkapan ke Kosakata Library, "
               "atau pilih salah satu kanjinya untuk Kanji Library. Pilih tujuan yang kamu mau.")


# ------------------------------------------------------------------ data kamus

def _kanji_dictionary(ch: str) -> DictionaryInfo:
    ref = kanji_ref.get(ch)
    if not ref:
        return DictionaryInfo(found=False, source="KANJIDIC2", attribution=kanji_ref.ATTRIBUTION)
    rad = Radical(number=ref["r"], character=ref.get("rc"), name_en=ref.get("rn")) if ref.get("r") else None
    kata = lambda s: "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c for c in s)  # noqa: E731
    return DictionaryInfo(
        found=True, source="KANJIDIC2", onyomi=[kata(r) for r in ref.get("on", [])], kunyomi=list(ref.get("kun", [])),
        readings=list(ref.get("on", [])) + [kanji_ref.strip_kun(k) for k in ref.get("kun", [])],
        meanings_en=list(ref.get("en", [])), jlpt=ref.get("j"), strokes=ref.get("s"), grade=ref.get("g"),
        frequency=ref.get("f"), radical=rad,
        common_words=[{"word": w[0], "reading": w[1], "meaning_en": w[2]} for w in ref.get("w", [])],
        attribution=kanji_ref.ATTRIBUTION)


def _vocab_dictionary(term: str, reading: str) -> DictionaryInfo:
    entries = vocab_ref.lookup(term)
    if not entries:
        return DictionaryInfo(found=False, source="JMdict", attribution=vocab_ref.ATTRIBUTION)
    main = next((e for e in entries if reading and reading in e["r"]), None) if reading else entries[0]
    others = [{"readings": e["r"], "meanings_en": e["g"][:2], "pos": e["p"]} for e in entries if e is not main][:4]
    if main is None:
        return DictionaryInfo(found=False, source="JMdict", other_readings=others, attribution=vocab_ref.ATTRIBUTION)
    pos = main["p"]
    return DictionaryInfo(found=True, source="JMdict", readings=main["r"], other_readings=others, meanings_en=main["g"],
                          pos=pos, pos_label=vocab_ref.POS_LABEL.get(pos[0]) if pos else None, jlpt=main.get("j"),
                          attribution=vocab_ref.ATTRIBUTION)


# ------------------------------------------------------------------ duplikat dan konteks

def _ctx_out(c: CollectionContext) -> ContextOut:
    return ContextOut(id=c.id, selected_text=c.selected_text, sentence=c.sentence, sentence_reading=c.sentence_reading,
                      translation_id=c.translation_id, translation_origin=c.translation_origin,
                      source_module=c.source_module, source_label=c.source_label, question_id=c.question_id,
                      document_id=c.document_id, note=c.note, created_at=c.created_at)


def _context_counts(db: Session, card_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not card_ids:
        return {}
    return dict(db.execute(select(CollectionContext.card_id, func.count()).where(CollectionContext.card_id.in_(card_ids))
                           .group_by(CollectionContext.card_id)).all())


def card_out(db: Session, user: User, card: StudyCard):
    lp = study_card_service._progress(db, user.id, [card]).get(card.id)
    return study_card_service.to_out(card, lp, _context_counts(db, [card.id]).get(card.id, 0))


def find_existing(db: Session, user: User, kind: str, term: str, reading: str) -> StudyCard | None:
    """Kanji: karakter sama. Kosakata: bentuk kamus sama DAN bacaan sama (atau salah satu bacaan kosong).
    Kata yang tulisannya sama tapi bacaannya beda (生物 せいぶつ/なまもの) dianggap kata lain."""
    k = StudyCardKind(kind)
    cards = list(db.scalars(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == k,
                                                    StudyCard.term == term.strip())))
    if k == StudyCardKind.KANJI or not cards:
        return cards[0] if cards else None
    reading = reading.strip()
    return next((c for c in cards if c.reading == reading), None) or next(
        (c for c in cards if not c.reading or not reading), None)


def _same_context(db: Session, card: StudyCard, sentence: str | None, question_id: uuid.UUID | None) -> bool:
    if not sentence:
        return False
    stmt = select(CollectionContext.id).where(CollectionContext.card_id == card.id, CollectionContext.sentence == sentence)
    stmt = stmt.where(CollectionContext.question_id == question_id if question_id else CollectionContext.question_id.is_(None))
    return db.scalar(stmt.limit(1)) is not None


# ------------------------------------------------------------------ preview dan AI

def _pick_term(body: PreviewIn) -> tuple[str, str, str]:
    """(selected_text, term, reading) untuk preview."""
    sel = _clean(body.text)
    if body.kind == "kanji":
        term = (body.term or "").strip() or next(iter(KANJI_RE.findall(sel)), "")
        if len(term) != 1 or not KANJI_RE.match(term):
            raise HTTPException(422, detail={"code": "not_kanji", "message": "Pilih satu karakter kanji untuk Kanji Library."})
        return sel, term, ""
    if body.term:
        return sel, body.term.strip(), (body.reading or "").strip() or _sudachi_reading(body.term.strip())
    ident = identify(sel)
    return sel, ident.lemma, (body.reading or "").strip() or ident.reading


def preview(db: Session, user: User, body: PreviewIn) -> PreviewOut:
    sel, term, reading = _pick_term(body)
    dic = _kanji_dictionary(term) if body.kind == "kanji" else _vocab_dictionary(term, reading)
    if body.kind == "vocabulary" and dic.found and reading not in dic.readings:
        reading = dic.readings[0]
    sentence = (body.context or "").strip() or None
    existing = find_existing(db, user, body.kind, term, reading)
    dup = None
    if existing is not None:
        dup = Duplicate(card=card_out(db, user, existing), same_context=_same_context(db, existing, sentence, body.question_id))
    return PreviewOut(kind=body.kind, selected_text=sel, term=term, reading=reading,
                      romaji=to_romaji(reading) if reading else None, dictionary=dic, sentence=sentence,
                      sentence_reading=_sudachi_reading(sentence) if sentence else None, duplicate=dup)


def _dictionary_line(kind: str, term: str, reading: str) -> str:
    if kind == "kanji":
        ref = kanji_ref.get(term)
        if not ref:
            return ""
        return (f"onyomi: {'、'.join(ref.get('on', []))}; kunyomi: {'、'.join(ref.get('kun', []))}; "
                f"english: {', '.join(ref.get('en', []))}; common_words: "
                + "; ".join(f"{w[0]}({w[1]}) {w[2]}" for w in ref.get("w", [])[:6]))
    e = vocab_ref.best(term, reading) if reading else vocab_ref.best(term)
    if not e:
        return ""
    return f"readings: {'、'.join(e['r'])}; pos: {', '.join(e['p'])}; english: {' / '.join(e['g'])}"


def enrich(db: Session, user: User, body: EnrichIn) -> EnrichOut:
    from app.ai.collect_study import COLLECT_PROMPT_VERSION, COLLECT_SYSTEM, CollectStudy, collect_block
    from app.services.ai_service import _call
    term = body.term.strip()
    if body.kind == "kanji" and (len(term) != 1 or not KANJI_RE.match(term)):
        raise HTTPException(422, detail={"code": "not_kanji", "message": "Pilih satu karakter kanji."})
    res, usage = _call(db, user, system=COLLECT_SYSTEM,
                       content=collect_block(body.kind, term, body.reading, _dictionary_line(body.kind, term, body.reading),
                                             (body.context or "").strip() or None),
                       schema=CollectStudy, prompt_version=COLLECT_PROMPT_VERSION, purpose="collect")
    data = res.model_dump()
    # contoh kalimat harus memakai kata/kanji yang dikoleksi
    stem = term if body.kind == "kanji" else term.rstrip("るうくぐすつぬぶむいだ") or term
    data["examples"] = [e for e in data["examples"] if stem in e["ja"] or term in e["ja"]][:3]
    if body.kind == "kanji":
        data["collocations"] = []
    if _dictionary_line(body.kind, term, body.reading):
        data["reading_guess"], data["pos_guess"] = "", ""
    return EnrichOut(**data, llm_model=usage.model)


# ------------------------------------------------------------------ simpan

def _add_context(db: Session, user: User, card: StudyCard, ctx: ContextIn | None) -> bool:
    if ctx is None:
        return False
    _note_form(card, ctx.selected_text)
    if ctx.question_id is not None:
        question_service.get_visible(db, user, ctx.question_id)
    if ctx.document_id is not None:
        doc = db.get(Document, ctx.document_id)
        if doc is None or doc.owner_id != user.id:
            raise HTTPException(404, detail={"code": "document_not_found", "message": "Dokumen tidak ditemukan."})
    sentence = (ctx.sentence or "").strip() or None
    if _same_context(db, card, sentence, ctx.question_id):
        return False
    translation = (ctx.translation_id or "").strip() or None
    db.add(CollectionContext(
        user_id=user.id, card_id=card.id, selected_text=ctx.selected_text.strip()[:64], sentence=sentence,
        sentence_reading=(ctx.sentence_reading or "").strip() or (_sudachi_reading(sentence) if sentence else None),
        translation_id=translation,
        translation_origin=(ContentOrigin.AI_GENERATED if ctx.translation_from_ai else ContentOrigin.USER) if translation else None,
        source_module=ctx.source_module, source_label=(ctx.source_label or "").strip()[:200] or None,
        question_id=ctx.question_id, document_id=ctx.document_id, note=(ctx.note or "").strip() or None))
    if card.source_question_id is None and ctx.question_id is not None:
        card.source_question_id = ctx.question_id
    return True


def _details(body: SaveIn, old: dict | None) -> dict:
    d = dict(old or {})
    wm = lambda xs: [x.model_dump() for x in xs]  # noqa: E731
    d.update({
        "meaning_en": body.meaning_en.strip(), "pos": body.pos.strip(), "jlpt": body.jlpt, "romaji": body.romaji.strip(),
        "usage_id": body.usage_id.strip(), "context_meaning_id": body.context_meaning_id.strip(),
        "examples": wm(body.examples), "collocations": wm(body.collocations), "synonyms": wm(body.synonyms),
        "antonyms": wm(body.antonyms), "field_origin": dict(body.field_origin),
    })
    if body.kind == "kanji":
        d["onyomi"], d["kunyomi"] = list(body.onyomi), list(body.kunyomi)
        ref = kanji_ref.get(body.term)
        if ref:
            d["words"] = d.get("words") or [f"{w[0]}({w[1]})" for w in ref.get("w", [])[:6]]
    elif body.examples:  # kompatibel dengan tampilan kartu hafalan lama
        d["example_ja"], d["example_id"] = body.examples[0].ja, body.examples[0].id
    return d


def _note_form(card: StudyCard, selected: str) -> None:
    """Catat bentuk yang ditemukan (食べます) bila berbeda dari bentuk kamus kartu (食べる)."""
    selected = selected.strip()
    if card.kind != StudyCardKind.VOCABULARY or not selected or selected == card.term:
        return
    d = dict(card.details or {})
    forms = list(d.get("forms") or [])
    if selected not in forms:
        d["forms"] = (forms + [selected])[:20]
        card.details = d


def _link_vocab(db: Session, user: User, card: StudyCard, body: SaveIn) -> None:
    """Kosakata yang disimpan dari Bank Soal/teks ikut masuk Vocabulary Library: level dari pilihan user, set pribadi,
    tautan ke database JLPT bila katanya ada, dan rujukan ke soal asalnya."""
    if card.kind != StudyCardKind.VOCABULARY:
        return
    from app.services import vocab_service
    if body.jlpt and body.action in ("create", "update"):
        if card.jlpt_level != body.jlpt:
            card.jlpt_level, card.set_id = body.jlpt, None
    vocab_service.link_card(db, user, card, body.context.question_id if body.context else None)


def save(db: Session, user: User, body: SaveIn) -> SaveOut:
    term, reading = body.term.strip(), body.reading.strip()
    if body.kind == "kanji" and (len(term) != 1 or not KANJI_RE.match(term)):
        raise HTTPException(422, detail={"code": "not_kanji", "message": "Kanji Library hanya menerima satu karakter kanji."})
    if body.kind == "kanji":
        reading = ""
    kind = StudyCardKind(body.kind)
    existing = find_existing(db, user, body.kind, term, reading)
    uses_ai = any(v == "ai" for v in body.field_origin.values())
    origin = ContentOrigin.USER if body.verified or not uses_ai else ContentOrigin.AI_GENERATED
    url = LIB_URL[body.kind].format(term=term)

    if existing is None:
        if body.action != "create":
            raise HTTPException(404, detail={"code": "card_not_found", "message": "Entri lama tidak ditemukan."})
        card = StudyCard(user_id=user.id, kind=kind, term=term, reading=reading, meaning_id=body.meaning_id.strip(),
                         details=_details(body, None), note=(body.note or "").strip() or None, origin=origin,
                         status=body.status, bookmarked=body.bookmarked, difficulty=body.difficulty,
                         tags=study_card_service.clean_tags(body.tags))
        db.add(card)
        db.flush()
        added = _add_context(db, user, card, body.context)
        _link_vocab(db, user, card, body)
        db.flush()
        return SaveOut(card=card_out(db, user, card), created=True, action="create", context_added=added, library_url=url)

    if body.action == "create":
        raise HTTPException(409, detail={"code": "duplicate", "message": "Item ini sudah ada di library kamu.",
                                         "card_id": str(existing.id)})
    card = existing
    if body.action == "update":
        card.meaning_id = body.meaning_id.strip()
        card.details = _details(body, card.details)
        card.origin = origin
        if reading and not card.reading:
            card.reading = reading
        if body.note and body.note.strip():
            card.note = body.note.strip()
        card.status, card.bookmarked = body.status, body.bookmarked
        if body.difficulty is not None:
            card.difficulty = body.difficulty
        card.tags = study_card_service.clean_tags(list(card.tags or []) + body.tags)
    elif body.action == "add_example" and body.context and body.context.sentence:
        d = dict(card.details or {})
        exs = list(d.get("examples") or [])
        sentence = body.context.sentence.strip()
        if all(e.get("ja") != sentence for e in exs):
            exs.append({"ja": sentence, "id": (body.context.translation_id or "").strip(), "from_context": True})
        d["examples"] = exs[:15]
        card.details = d
    added = _add_context(db, user, card, body.context)
    _link_vocab(db, user, card, body)
    db.flush()
    return SaveOut(card=card_out(db, user, card), created=False, action=body.action, context_added=added, library_url=url)


def quick_save(db: Session, user: User, body: QuickSaveIn) -> QuickSaveOut:
    """Simpan satu kata/kanji dari soal ke koleksi (Favorit) memakai data kamus terbuka, tanpa AI.
    Bila sudah ada di koleksi, tidak ada yang diubah dan notice 言葉あり dikembalikan."""
    text = _clean(body.text)
    if not text or not JP_RE.search(text):
        raise HTTPException(422, detail={"code": "not_japanese", "message": "Pilih teks bahasa Jepang."})
    kind = body.kind or ("kanji" if len(text) == 1 and KANJI_RE.match(text) else "vocabulary")
    sentence = body.context.sentence if body.context else None
    p = preview(db, user, PreviewIn(kind=kind, text=text, context=sentence,
                                    question_id=body.context.question_id if body.context else None))
    if p.duplicate is not None:
        return QuickSaveOut(status="exists", notice="言葉あり", card=p.duplicate.card,
                            library_url=LIB_URL[kind].format(term=p.term))
    d = p.dictionary
    origin = {k: "dictionary" for k, v in (("meaning_en", d.meanings_en), ("pos", d.pos), ("jlpt", d.jlpt),
                                             ("onyomi", d.onyomi), ("kunyomi", d.kunyomi)) if v}
    ctx = body.context or ContextIn(selected_text=text)
    ctx = ctx.model_copy(update={"selected_text": text[:64]})
    save_in = SaveIn(kind=kind, action="create", term=p.term, reading=p.reading, meaning_id="-",
                     meaning_en="; ".join(d.meanings_en[:3]), pos=d.pos[0] if d.pos else "", jlpt=d.jlpt,
                     romaji=p.romaji or "", onyomi=d.onyomi, kunyomi=d.kunyomi, field_origin=origin, context=ctx)
    save_in.meaning_id = ""  # arti Indonesia diisi user atau AI nanti, kamus hanya punya arti Inggris
    out = save(db, user, save_in)
    return QuickSaveOut(status="saved", notice="保存済み", card=out.card, library_url=out.library_url)


# ------------------------------------------------------------------ daftar

def recent(db: Session, user: User, kind: str | None, limit: int) -> RecentList:
    stmt = select(StudyCard).where(StudyCard.user_id == user.id)
    if kind:
        stmt = stmt.where(StudyCard.kind == StudyCardKind(kind))
    # urutkan berdasarkan konteks terakhir atau waktu dibuat
    last_ctx = (select(CollectionContext.card_id, func.max(CollectionContext.created_at).label("at"))
                .where(CollectionContext.user_id == user.id).group_by(CollectionContext.card_id).subquery())
    stmt = (stmt.join(last_ctx, last_ctx.c.card_id == StudyCard.id)
            .order_by(last_ctx.c.at.desc()).limit(limit))
    cards = list(db.scalars(stmt))
    prog = study_card_service._progress(db, user.id, cards)
    counts = _context_counts(db, [c.id for c in cards])
    items = []
    for c in cards:
        ctx = db.scalar(select(CollectionContext).where(CollectionContext.card_id == c.id)
                        .order_by(CollectionContext.created_at.desc()).limit(1))
        items.append(RecentItem(card=study_card_service.to_out(c, prog.get(c.id), counts.get(c.id, 0)),
                                last_context=_ctx_out(ctx) if ctx else None))
    return RecentList(items=items)


def collection_for(db: Session, user: User, card: StudyCard | None) -> CardCollection | None:
    if card is None:
        return None
    ctxs = list(db.scalars(select(CollectionContext).where(CollectionContext.card_id == card.id)
                           .order_by(CollectionContext.created_at.desc()).limit(50)))
    return CardCollection(card=card_out(db, user, card), contexts=[_ctx_out(c) for c in ctxs])


def delete_context(db: Session, user: User, context_id: uuid.UUID) -> None:
    c = db.get(CollectionContext, context_id)
    if c is None or c.user_id != user.id:
        raise HTTPException(404, detail={"code": "context_not_found", "message": "Konteks tidak ditemukan."})
    db.delete(c)


