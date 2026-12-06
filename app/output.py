from datetime import datetime
from html import escape
from io import BytesIO

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from app.config import Config


def generate_pdf(topic: str, report: str) -> bytes:
    buffer = BytesIO()
    document = SimpleDocTemplate(buffer, pagesize=A4, title=topic)
    styles = getSampleStyleSheet()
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


async def get_report_diff(config: Config, topic: str) -> str | None:
    from app.memory import ltm_diff

    return await ltm_diff(config, topic)
