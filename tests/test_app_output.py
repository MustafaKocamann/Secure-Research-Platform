import unittest
from datetime import datetime

from app.output import generate_json_report, generate_pdf


class OutputTests(unittest.TestCase):
    def test_generate_pdf_escapes_markup_and_returns_pdf(self):
        pdf = generate_pdf("<Research>", "A & B\n<finding>")

        self.assertTrue(pdf.startswith(b"%PDF-"))

    def test_generate_pdf_embeds_a_font_with_turkish_glyphs(self):
        from reportlab.pdfbase import pdfmetrics

        text = "Çeviri, doğrulama, şüphe ve araştırma"
        self.assertTrue(generate_pdf(text, text).startswith(b"%PDF-"))
        for name in ("ResearchTitle", "ResearchText"):
            self.assertTrue(all(ord(char) in pdfmetrics.getFont(name).face.charToGlyph for char in text))

    def test_generate_json_report_includes_metadata_and_report(self):
        created_at = datetime(2026, 12, 6, 12, 0)

        result = generate_json_report("Research", "Findings", "job-1", created_at)

        self.assertEqual(
            result,
            {
                "job_id": "job-1",
                "topic": "Research",
                "created_at": "2026-12-06T12:00:00",
                "report": "Findings",
            },
        )


if __name__ == "__main__":
    unittest.main()
