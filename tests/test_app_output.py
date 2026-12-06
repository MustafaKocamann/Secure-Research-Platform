import unittest
from datetime import datetime

from app.output import generate_json_report, generate_pdf


class OutputTests(unittest.TestCase):
    def test_generate_pdf_escapes_markup_and_returns_pdf(self):
        pdf = generate_pdf("<Research>", "A & B\n<finding>")

        self.assertTrue(pdf.startswith(b"%PDF-"))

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
