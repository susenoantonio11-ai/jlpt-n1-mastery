"""Data tiruan pengayaan untuk provider mock (test dan demo lokal tanpa API key).

Isi sengaja diberi awalan [MOCK] supaya tidak pernah tertukar dengan penjelasan sungguhan."""
import re


def _options(user_content: str) -> list[str]:
    return re.findall(r"^\d+\. (.+)$", user_content, flags=re.M)


def _key(user_content: str) -> int | None:
    m = re.search(r"<answer_key[^>]*>(\d+)</answer_key>", user_content)
    return int(m.group(1)) if m else None


def mock_kanji(user_content: str):
    from app.ai.kanji_study import Example, KanjiStudy, RelatedKanji, Tip, WordItem
    import re
    m = re.search(r"<kanji>(.)</kanji>", user_content)
    ch = m.group(1) if m else "字"
    return KanjiStudy(
        meaning_id="[MOCK] membalik, mengubah",
        explanation_id=f"[MOCK] Kanji {ch} dipakai untuk makna membalik atau mengubah arah.",
        examples=[Example(ja=f"ページを{ch}す。", id="[MOCK] Membalik halaman.")],
        synonyms=[WordItem(word="変更", reading="へんこう", meaning_id="[MOCK] perubahan")],
        antonyms=[],
        related_kanji=[RelatedKanji(character="番", reason_id="[MOCK] bentuk kiri mirip")],
        tips=[Tip(title="[MOCK] Perhatikan konteks", body="[MOCK] Lihat kata di sekitarnya.")],
    )


def mock_collect(user_content: str):
    import re

    from app.ai.collect_study import CollectStudy, Example, WordMeaning
    m = re.search(r"<term>(.*?)</term>", user_content)
    term = m.group(1) if m else "語"
    has_ctx = "<context>" in user_content
    has_dict = "<dictionary></dictionary>" not in user_content
    return CollectStudy(
        meaning_id=f"[MOCK] arti {term}",
        context_meaning_id=f"[MOCK] Di kalimat ini {term} berarti contoh." if has_ctx else "",
        sentence_translation_id="[MOCK] Terjemahan kalimat konteks." if has_ctx else "",
        usage_id="[MOCK] Dipakai dalam bahasa tulisan.",
        examples=[Example(ja=f"{term}の例文{i}です。", id=f"[MOCK] Contoh {i}.") for i in (1, 2, 3)],
        collocations=[WordMeaning(word=f"{term}を見る", meaning_id="[MOCK] kolokasi")],
        synonyms=[], antonyms=[],
        reading_guess="" if has_dict else "もっく", pos_guess="" if has_dict else "noun",
        uncertain=[],
    )


def mock_for(schema, user_content: str):
    from app.ai.collect_study import CollectStudy
    from app.ai.kanji_study import KanjiStudy
    if schema is KanjiStudy:
        return mock_kanji(user_content)
    if schema is CollectStudy:
        return mock_collect(user_content)
    from app.ai.enrichment import (
        AssistResult, Enrichment, GrammarItem, KanjiItem, OptionNote, PatternSegment, ReadingGuide, SentencePattern,
        TutorReply, VocabItem,
    )
    if schema is Enrichment:
        opts = _options(user_content) or ["-", "-"]
        pos = _key(user_content) or 1
        return Enrichment(
            translation_id="[MOCK] Terjemahan contoh.",
            sentence_analysis_id="[MOCK] Uraian struktur kalimat.",
            answer_position=pos,
            correct_explanation_id=f"[MOCK] Pilihan {pos} benar karena contoh.",
            option_notes=[OptionNote(position=i, note_id=f"[MOCK] Catatan pilihan {i}.") for i in range(1, len(opts) + 1)],
            vocabulary=[VocabItem(word="納得", reading="なっとく", meaning_id="[MOCK] mengerti dan menerima")],
            grammar=[GrammarItem(pattern="〜ものの", meaning_id="[MOCK] walaupun", explanation_id="[MOCK] konsesi",
                                 example_ja="行ったものの、会えなかった。", example_id="[MOCK] Walaupun pergi, tidak bertemu.")],
            strategy_id="[MOCK] Baca seluruh kalimat dulu.",
            key_points=["[MOCK] Poin kunci 1.", "[MOCK] Poin kunci 2."],
            kanji=[KanjiItem(character="納", onyomi=["ノウ", "ナッ"], kunyomi=["おさ.める"], meaning_id="[MOCK] menyimpan",
                             words=["納得(なっとく)"])],
            sentence_pattern=SentencePattern(
                formula="[MOCK] A ものの、B", clue_id="[MOCK] Kata sebelum kurung.",
                breakdown=[PatternSegment(segment_ja="行った", role_id="[MOCK] klausa A"),
                           PatternSegment(segment_ja="ものの", role_id="[MOCK] penghubung konsesif")],
            ) if "<category>grammar" in user_content else None,
            reading_guide=ReadingGuide(
                main_idea_id="[MOCK] Gagasan utama.", paragraph_summaries=["[MOCK] Paragraf 1."],
                question_focus_id="[MOCK] Fokus soal.", evidence_ja="[MOCK]", evidence_id="[MOCK] Bukti.",
                signal_words=["しかし"],
            ) if "<category>reading" in user_content else None,
            image_explanation_id="[MOCK] Gambar menunjukkan empat tempat." if "<image_attached/>" in user_content else None,
            confidence=0.5,
        )
    if schema is AssistResult:
        return AssistResult(category="grammar", question_type="fill_blank", difficulty=3,
                            translation_id="[MOCK] Terjemahan.", explanation_id="[MOCK] Penjelasan.",
                            suggested_position=1, issues=[], grammar_patterns=["〜ものの"])
    if schema is TutorReply:
        last = user_content.rsplit("<student>", 1)[-1].split("</student>", 1)[0].strip()
        return TutorReply(reply=f"[MOCK] Kamu bertanya: {last[:200]}")
    raise NotImplementedError(f"Mock untuk {schema.__name__} belum tersedia")


def mock_transcript():
    from app.ai.transcription import Segment, Transcript, TranscriptVocab
    return Transcript(
        segments=[Segment(start=0, end=1.0, speaker="女", text_ja="[MOCK] すみません、会議室はどこですか。"),
                  Segment(start=1.0, end=2.0, speaker="男", text_ja="[MOCK] 三階の奥です。")],
        vocabulary=[TranscriptVocab(word="会議室", reading="かいぎしつ", meaning_id="[MOCK] ruang rapat")],
        summary_id="[MOCK] Seorang perempuan menanyakan letak ruang rapat.")
