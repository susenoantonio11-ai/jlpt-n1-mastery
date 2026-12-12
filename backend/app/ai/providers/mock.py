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
                return ExtractionResult(transcribed_text="", questions=[],
                                        notes="Provider mock tidak bisa membaca gambar."), LLMUsage(0, 0, self.model)
            body = user_content.split("<document>", 1)[-1].rsplit("</document>", 1)[0]
            res = extract(body)
            for q in res.questions:
                if q.answer.source == "none" and q.options:
                    # Tiruan perilaku AI: memberi saran jawaban yang WAJIB diverifikasi
                    q.answer.position, q.answer.source = 1, "ai_suggested"
            return res, LLMUsage(len(user_content), 0, self.model)
        from app.ai.mock_enrichment import mock_for
        return mock_for(schema, user_content), LLMUsage(len(user_content), 0, self.model)
