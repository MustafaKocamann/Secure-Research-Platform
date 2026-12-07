import asyncio
import json
import uuid
import logging
from collections.abc import Coroutine
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Annotated, Literal
from fastapi import FastAPI, HTTPException, Depends
from fastapi.responses import FileResponse, Response, RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints
import redis.asyncio as aioredis

logging.basicConfig(
    level=logging.INFO,
    format='{"time":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","message":"%(message)s"}',
)
logger = logging.getLogger(__name__)

from app.config import Config
from app.pool import init_pool, close_pool
from app.auth import Authenticated, require_admin, router as auth_router
from app.cache import cache_get, cache_set
from app.guardrails import validate_input, validate_output
from app.memory import session_add, session_get, ltm_search, ltm_search_related, ltm_store, ltm_diff, db_migrate
from app.queue import push_job, get_result, set_result, ensure_group, consume_jobs, ack_job
from app.agents import build_graph, ResearchState
from app.output import generate_pdf, generate_json_report
from app.eval import evaluate_report, run_batch_evaluation, fetch_recent_topics
from app.tavily import SearchUnavailable
from app.tensorzero import InferenceContext, usage_totals

config: Config
redis_client: aioredis.Redis = None
graph = None
background_tasks: set[asyncio.Task] = set()


def _background(work: Coroutine) -> asyncio.Task:
    async def run():
        try:
            await work
        except Exception as exc:
            logger.error("Background work failed (%s)", type(exc).__name__)

    task = asyncio.create_task(run())
    background_tasks.add(task)
    task.add_done_callback(background_tasks.discard)
    return task


async def _rate_limit(principal: Authenticated) -> None:
    key = f"tenant:{principal.user_id}:ratelimit"
    count = await redis_client.incr(key)
    if count == 1:
        await redis_client.expire(key, config.rate_limit_window)
    if count > config.rate_limit_requests:
        raise HTTPException(status_code=429, detail="Rate limit exceeded. Try again later.")


async def _worker_loop():
    while True:
        try:
            jobs = await consume_jobs(redis_client, config)
            for job in jobs:
                _background(_process_job(job["data"], job["msg_id"]))
        except Exception:
            await asyncio.sleep(1)


async def _process_job(data: dict, msg_id: str):
    job_id = data["job_id"]
    topic = data["topic"]
    session_id = data["session_id"]
    user_id = data["user_id"]
    context = InferenceContext(user_id, session_id, job_id)
    output_format = data.get("output_format", "text")
    log = logging.getLogger(f"job.{job_id[:8]}")
    try:
        log.info("Starting research job")
        history = await session_get(redis_client, user_id, session_id)
        previous = await cache_get(redis_client, config, user_id, topic)
        if not previous:
            match = await ltm_search(config, user_id, topic)
            previous = match["report"] if match else await ltm_search_related(config, user_id, topic)
        language = data.get("language", "en")
        final_state = await graph.ainvoke(ResearchState(
            topic=topic, context=context, language=language,
            session_history=history, ltm_context=previous or "",
        ))
        report_text = final_state["report"]
        verification = final_state["verification"]
        sources = [source.model_dump(mode="json") for source in final_state["sources"]]
        evidence = verification.model_dump(mode="json")
        ok, reason = await validate_output(
            config, json.dumps({"report": report_text, "sources": sources, "verification": evidence}, ensure_ascii=False),
        )
        if not ok:
            await set_result(redis_client, config, user_id, job_id, {"status": "blocked", "error": reason})
            return
        sources_only = final_state.get("sources_only", False)
        actual_language = "und" if sources_only else "en" if final_state.get("translation_unavailable") else language
        if not sources_only:
            await ltm_store(user_id, topic, report_text, job_id)
            if verification.verified:
                await cache_set(redis_client, config, user_id, topic, report_text)
            await session_add(redis_client, config, user_id, session_id, "assistant", report_text[:config.session_content_truncate])
        result = {
            "status": "done", "topic": topic, "report": report_text,
            "diff": None if sources_only else await ltm_diff(user_id, topic), "session_id": session_id,
            "language": actual_language, "requested_language": language, "sources_only": sources_only,
            "sources": sources, "verification": evidence,
        }

        if output_format == "pdf":
            pdf_bytes = generate_pdf(topic, report_text)
            result["pdf_base64"] = __import__("base64").b64encode(pdf_bytes).decode()
        elif output_format == "json":
            result["structured"] = generate_json_report(topic, report_text, job_id, datetime.utcnow())
            result["structured"].update(
                language=actual_language, requested_language=language, sources_only=sources_only,
                sources=sources, verification=evidence,
            )

        await set_result(redis_client, config, user_id, job_id, result)
        if not sources_only:
            _background(evaluate_report(config, context, topic, report_text))
        log.info("Job completed successfully")
    except SearchUnavailable as exc:
        await set_result(redis_client, config, user_id, job_id, {"status": "error", "error": str(exc)})
    except Exception as e:
        log.error("Job failed (%s)", type(e).__name__)
        await set_result(redis_client, config, user_id, job_id, {"status": "error", "error": "Research could not complete."})
    finally:
        await ack_job(redis_client, config, msg_id)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global config, redis_client, graph
    config = Config()
    redis_client = await aioredis.from_url(config.redis_url, decode_responses=True)
    await init_pool(config)
    await db_migrate()
    await ensure_group(redis_client, config)
    graph = build_graph(config)
    app.state.config = config
    worker = asyncio.create_task(_worker_loop())
    try:
        yield
    finally:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)
        await asyncio.gather(*background_tasks, return_exceptions=True)
        await redis_client.aclose()
        await close_pool()


app = FastAPI(title="Research Agent API", lifespan=lifespan)
app.include_router(auth_router)
FRONTEND_DIST = Path(__file__).resolve().parents[1] / "pyrit_dashboard" / "frontend" / "dist"
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="research-assets")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


Topic = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
SessionId = Annotated[str, StringConstraints(max_length=128, pattern=r"^[^/\\\x00-\x1f\x7f]*$")]
Language = Annotated[str, StringConstraints(pattern=r"^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$")]


class ResearchRequest(BaseModel):
    topic: Topic
    session_id: SessionId = ""
    output_format: Literal["text", "pdf", "json"] = "text"
    language: Language = "en"


@app.get("/", include_in_schema=False)
async def frontend():
    index = FRONTEND_DIST / "research.html"
    if not index.is_file():
        return RedirectResponse(url="/docs")
    return FileResponse(index, headers={
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
    })


@app.get("/health")
async def health():
    try:
        await redis_client.ping()
        redis_ok = True
    except Exception:
        redis_ok = False
    return {
        "status": "ok" if redis_ok else "degraded",
        "redis": "ok" if redis_ok else "error",
    }


@app.post("/research", dependencies=[Depends(_rate_limit)])
async def start_research(req: ResearchRequest, principal: Authenticated):
    if not config.tavily_api_key:
        raise HTTPException(status_code=503, detail="Web search is not configured.")
    ok, reason = await validate_input(config, req.topic)
    if not ok:
        raise HTTPException(status_code=400, detail=reason)
    session_id = req.session_id or str(uuid.uuid4())
    await session_add(redis_client, config, principal.user_id, session_id, "user", req.topic)
    job_id = await push_job(
        redis_client, config, principal.user_id, req.topic, session_id, req.output_format, req.language.lower(),
    )
    return {"job_id": job_id, "session_id": session_id}


@app.get("/result/{job_id}")
async def get_job_result(job_id: uuid.UUID, principal: Authenticated):
    result = await get_result(redis_client, principal.user_id, str(job_id))
    if result is None:
        return {"status": "pending"}
    return result


@app.get("/session/{session_id}")
async def get_session(session_id: SessionId, principal: Authenticated):
    messages = await session_get(redis_client, principal.user_id, session_id)
    return {"session_id": session_id, "messages": messages}


@app.get("/diff")
@app.get("/diff/{topic}")
async def report_diff(topic: Topic, principal: Authenticated):
    diff = await ltm_diff(principal.user_id, topic)
    return {"topic": topic, "diff": diff or "No previous report found."}


@app.get("/result/{job_id}/pdf")
async def download_pdf(job_id: uuid.UUID, principal: Authenticated):
    result = await get_result(redis_client, principal.user_id, str(job_id))
    if not result or result.get("status") != "done":
        raise HTTPException(status_code=404, detail="Report not ready")
    pdf_bytes = generate_pdf(result.get("topic", "Report"), result["report"])
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={job_id}.pdf"},
    )


@app.get("/stats", dependencies=[Depends(require_admin)])
async def stats():
    info = await redis_client.info()
    keys = await redis_client.dbsize()
    cache_keys = len([k async for k in redis_client.scan_iter("tenant:*:semantic:*")])
    session_keys = len([k async for k in redis_client.scan_iter("tenant:*:session:*")])
    return {
        "redis": {
            "total_keys": keys,
            "cache_entries": cache_keys,
            "active_sessions": session_keys,
            "memory_used_mb": round(info["used_memory"] / 1024 / 1024, 2),
            "connected_clients": info["connected_clients"],
            "uptime_hours": round(info["uptime_in_seconds"] / 3600, 1),
        },
        "tensorzero_url": config.tensorzero_url,
        "guardrail_id": config.bedrock_guardrail_id,
    }


@app.get("/evaluate/{job_id}", dependencies=[Depends(_rate_limit)])
async def evaluate_job(job_id: uuid.UUID, principal: Authenticated):
    result = await get_result(redis_client, principal.user_id, str(job_id))
    if not result or result.get("status") != "done" or result.get("sources_only"):
        raise HTTPException(status_code=404, detail="Job not done yet")
    context = InferenceContext(principal.user_id, result.get("session_id") or "legacy", str(job_id))
    scores = await evaluate_report(config, context, result["topic"], result["report"])
    return {"job_id": job_id, "topic": result["topic"], "scores": scores}


class BatchEvalRequest(BaseModel):
    topics: list[Topic] = Field(default_factory=list, max_length=10)


@app.post("/run-evaluation", dependencies=[Depends(_rate_limit)])
async def trigger_batch_evaluation(req: BatchEvalRequest, principal: Authenticated):
    if not config.tavily_api_key:
        raise HTTPException(status_code=503, detail="Web search is not configured.")
    topics = req.topics if req.topics else await fetch_recent_topics(principal.user_id)
    if not topics:
        raise HTTPException(status_code=400, detail="No topics found. Submit at least one research job first.")
    session_id = str(uuid.uuid4())
    _background(run_batch_evaluation(config, graph, principal.user_id, session_id, topics))
    return {"message": "Batch evaluation started in background", "topics": len(topics), "session_id": session_id}


@app.get("/usage")
async def get_usage(principal: Authenticated, session_id: SessionId | None = None):
    return {
        "user_id": principal.user_id, "session_id": session_id,
        **await usage_totals(principal.user_id, session_id),
    }
