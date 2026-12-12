"""Data tiruan pengayaan untuk provider mock (test dan demo lokal tanpa API key).

Isi sengaja diberi awalan [MOCK] supaya tidak pernah tertukar dengan penjelasan sungguhan."""
import re


def _options(user_content: str) -> list[str]:
    return re.findall(r"^\d+\. (.+)$", user_content, flags=re.M)


def _key(user_content: str) -> int | None:
    m = re.search(r"<answer_key[^>]*>(\d+)</answer_key>", user_content)
    return int(m.group(1)) if m else None


def mock_for(schema, user_content: str):
    from app.ai.enrichment import (
        AssistResult, Enrichment, GrammarItem, OptionNote, TutorReply, VocabItem,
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
