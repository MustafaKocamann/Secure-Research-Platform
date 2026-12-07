from datetime import datetime
from html import escape
from io import BytesIO

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

pdfmetrics.registerFont(TTFont("ResearchText", "Vera.ttf"))
pdfmetrics.registerFont(TTFont("ResearchTitle", "VeraBd.ttf"))


def generate_pdf(topic: str, report: str) -> bytes:
    buffer = BytesIO()
    document = SimpleDocTemplate(buffer, pagesize=A4, title=topic)
    styles = getSampleStyleSheet()
    styles["Title"].fontName = "ResearchTitle"
    styles["BodyText"].fontName = "ResearchText"
    content = [Paragraph(escape(topic), styles["Title"]), Spacer(1, 12)]

    for line in report.splitlines():
        content.append(Paragraph(escape(line) or "&nbsp;", styles["BodyText"]))
        content.append(Spacer(1, 4))

    document.build(content)
    return buffer.getvalue()


def generate_json_report(
    topic: str,
    report: str,
    job_id: str,
    created_at: datetime,
) -> dict[str, str]:
    return {
        "job_id": job_id,
        "topic": topic,
        "created_at": created_at.isoformat(),
        "report": report,
    }
