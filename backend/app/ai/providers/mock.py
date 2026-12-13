"""Provider tiruan untuk test dan demo lokal. Tidak memanggil jaringan.

Untuk ekstraksi memakai detektor pola teks, sehingga alur upload -> review bisa diuji end-to-end
tanpa API key. Lampiran gambar/PDF scan tidak bisa dibaca oleh provider ini."""
from app.ai.providers.base import Attachment, LLMUsage, T


class MockProvider:
    name = "mock"
    model = "mock-1"

    def generate_structured(self, *, system: str, user_content: str, schema: type[T], prompt_version: str,
                            attachments: list[Attachment] | None = None) -> tuple[T, LLMUsage]:
        from app.ai.extraction import ExtractionResult
        if schema is ExtractionResult:
            from app.services.rule_extractor import extract
            if attachments:
                # Tiruan OCR: satu soal choukai bergambar per halaman, agar alur potong gambar bisa diuji
                from app.ai.extraction import DetectedAnswer, DetectedQuestion
                q = DetectedQuestion(
                    number="1", section="問題1", category="listening", question_type="listening_task",
                    stem_ja="[MOCK] 1番 男の人はこのあと何をしますか。", options=["1", "2", "3", "4"],
                    answer=DetectedAnswer(source="none"), confidence=0.5,
                    figure_description_id="[MOCK] Empat gambar: 1 kantor pos, 2 bank, 3 toko buku, 4 stasiun.",
                    figure_box=[100, 100, 600, 900])
                return ExtractionResult(transcribed_text="[MOCK] 1番", questions=[q]), LLMUsage(0, 0, self.model)
            body = user_content.split("<document>", 1)[-1].rsplit("</document>", 1)[0]
            res = extract(body)
            for q in res.questions:
                if q.answer.source == "none" and q.options:
                    # Tiruan perilaku AI: memberi saran jawaban yang WAJIB diverifikasi
                    q.answer.position, q.answer.source = 1, "ai_suggested"
            return res, LLMUsage(len(user_content), 0, self.model)
        from app.ai.grammar_study import GrammarEnrichment, GrammarExtraction
        if schema is GrammarExtraction:
            from app.ai.mock_enrichment import mock_grammar_extraction
            return mock_grammar_extraction(user_content, bool(attachments)), LLMUsage(len(user_content), 0, self.model)
        if schema is GrammarEnrichment:
            from app.ai.mock_enrichment import mock_grammar_enrichment
            return mock_grammar_enrichment(user_content), LLMUsage(len(user_content), 0, self.model)
        from app.ai.kanji_translate import KanjiTranslation
        if schema is KanjiTranslation:
            from app.ai.mock_enrichment import mock_kanji_translation
            return mock_kanji_translation(user_content), LLMUsage(len(user_content), 0, self.model)
        from app.ai.vocab_translate import VocabTranslation
        if schema is VocabTranslation:
            from app.ai.mock_enrichment import mock_vocab_translation
            return mock_vocab_translation(user_content), LLMUsage(len(user_content), 0, self.model)
        from app.ai.transcription import Transcript
        if schema is Transcript:
            from app.ai.mock_enrichment import mock_transcript
            return mock_transcript(), LLMUsage(0, 0, self.model)
        from app.ai.mock_enrichment import mock_for
        return mock_for(schema, user_content), LLMUsage(len(user_content), 0, self.model)
