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


def mock_grammar_extraction(user_content: str, scan: bool):
    """Tiruan tahap 1: teks memakai detektor aturan, scan memberi satu pola tetap.
    Perkiraan level tiruan: level dokumen bila ada, selain itu N2 dengan confidence rendah (harus direview)."""
    from app.ai.grammar_study import FoundPattern, GrammarExtraction, IgnoredItem, SourceExample
    if scan:
        return GrammarExtraction(
            transcribed_text="[MOCK] N1 文法\n～ないことには：kalau tidak ... maka tidak\n例：実際に見ないことには、何とも言えない。",
            patterns=[FoundPattern(
                pattern="～ないことには", reading="ないことには", meaning_source="kalau tidak ... maka tidak",
                explanation_source="", formation_source="",
                examples=[SourceExample(ja="実際に見ないことには、何とも言えない。", translation="")],
                level_in_document=0, level_evidence="", predicted_level=2, level_confidence=0.55,
                confidence=0.7, page=0, section="")],
            ignored=[IgnoredItem(text="[MOCK] judul halaman", kind="heading")])
    from app.services.grammar_rule_extractor import extract
    body = user_content.split("<document>", 1)[-1].rsplit("</document>", 1)[0]
    res = extract(body)
    for p in res.patterns:
        if p.level_in_document:
            p.predicted_level, p.level_confidence = p.level_in_document, 0.9
        else:
            p.predicted_level, p.level_confidence = 2, 0.6
    return res


def mock_grammar_enrichment(user_content: str):
    from app.ai.grammar_study import EnrichedPattern, EnrichExample, GrammarEnrichment, SimilarPattern
    items = []
    for key, body in re.findall(r'<pattern key="(.*?)">(.*?)</pattern>', user_content, flags=re.S):
        src_ex = re.findall(r"^- (.+?)(?: \((.*)\))?$", body.split("examples:", 1)[-1], flags=re.M)
        examples = [EnrichExample(ja=ja, id=f"[MOCK] Terjemahan contoh {i + 1}.", en=f"[MOCK] Example translation {i + 1}.")
                    for i, (ja, _) in enumerate(src_ex[:3])]
        fillers = ["毎日図書館で日本語を勉強する。", "先生に質問してから、宿題を始めた。", "雨が降っても試合は行われる。"]
        while len(examples) < 3:
            n = len(examples) + 1
            examples.append(EnrichExample(ja=fillers[n - 1], id=f"[MOCK] Contoh buatan AI {n}.", en=f"[MOCK] AI example {n}."))
        core = key.replace("～", "").replace("〜", "")
        items.append(EnrichedPattern(
            key=key, reading=core, category="[MOCK] Penekanan", meaning_id=f"[MOCK] arti {core}",
            meaning_en=f"[MOCK] meaning of {core}", explanation_id=f"[MOCK] Penjelasan pola {key}.",
            explanation_en=f"[MOCK] Explanation of {key}.", formation=f"V-る / N + {core}", connections="N, V-る",
            usage_notes="[MOCK] Dipakai dalam tulisan.", nuance="[MOCK] Nuansa tegas.", formality="formal",
            similar=[SimilarPattern(pattern="～にすぎない", difference_id="[MOCK] Bedanya mengecilkan arti.")],
            common_mistakes="[MOCK] Tertukar dengan pola mirip.", exam_tips="[MOCK] Perhatikan kata sebelum pola.",
            examples=examples, predicted_level=2, level_confidence=0.6))
    return GrammarEnrichment(items=items)


def mock_for(schema, user_content: str):
    from app.ai.collect_study import CollectStudy
    from app.ai.kanji_study import KanjiStudy
    if schema is KanjiStudy:
        return mock_kanji(user_content)
    if schema is CollectStudy:
        return mock_collect(user_content)
    from app.ai.mock_analysis import MockAnalysis, Recommendation
    if schema is MockAnalysis:
        return MockAnalysis(
            summary="[MOCK] Analisis contoh. Skor di atas adalah estimasi, bukan skor resmi JLPT.",
            strengths=["[MOCK] Kekuatan contoh."], weaknesses=["[MOCK] Kelemahan contoh."],
            recommendations=[Recommendation(title="[MOCK] Ulangi soal yang salah", detail="[MOCK] Detail.",
                                            category="general")])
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


def mock_vocab_translation(user_content: str):
    """Tiruan terjemahan kosakata: satu item per baris [n] dengan arti Inggris disalin berlabel [MOCK]."""
    import re

    from app.ai.vocab_translate import TranslatedItem, VocabTranslation
    items = []
    for m in re.finditer(r"^\[(\d+)\] (\S+) .*?\| EN: ([^|\n]+)(\| contoh: ([^|\n]+))?", user_content, re.M):
        items.append(TranslatedItem(index=int(m.group(1)), meaning_id=f"[MOCK] arti {m.group(3).strip()[:60]}",
                                    example_id="[MOCK] terjemahan contoh" if m.group(5) else ""))
    return VocabTranslation(items=items)


def mock_kanji_translation(user_content: str):
    """Tiruan terjemahan kanji: arti Inggris disalin berlabel [MOCK], jumlah kata/kalimat sesuai input."""
    import re

    from app.ai.kanji_translate import KanjiTranslatedItem, KanjiTranslation
    items = []
    for block in re.split(r"(?m)^(?=\[\d+\] )", user_content.split("<kanji>", 1)[-1]):
        m = re.match(r"\[(\d+)\] (\S) \| EN: ([^\n]+)", block)
        if not m:
            continue
        nw = len(re.findall(r"(?m)^  kata: ", block))
        ns = len(re.findall(r"(?m)^  kalimat: ", block))
        items.append(KanjiTranslatedItem(index=int(m.group(1)), meaning_id=f"[MOCK] {m.group(3).strip()[:40]}",
                                         words_id=[f"[MOCK] arti kata {i + 1}" for i in range(nw)],
                                         sentences_id=[f"[MOCK] terjemahan kalimat {i + 1}" for i in range(ns)]))
    return KanjiTranslation(items=items)
