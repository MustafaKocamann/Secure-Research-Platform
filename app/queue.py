import json
import uuid
import redis.asyncio as aioredis
from app.config import Config
from app.auth import LEGACY_USER


async def push_job(
    redis: aioredis.Redis, config: Config, user_id: str, topic: str,
    session_id: str, output_format: str, language: str,
) -> str:
    job_id = str(uuid.uuid4())
    await redis.xadd(f"{config.stream_key}:tenant", {
        "job_id": job_id,
        "topic": topic,
        "session_id": session_id,
        "output_format": output_format,
        "user_id": user_id,
        "language": language,
    })
    return job_id


async def get_result(redis: aioredis.Redis, user_id: str, job_id: str) -> dict | None:
    data = await redis.get(f"tenant:{user_id}:result:{job_id}")
    if data is None and user_id == LEGACY_USER:
        data = await redis.get(f"result:{job_id}")
    return json.loads(data) if data else None


async def set_result(redis: aioredis.Redis, config: Config, user_id: str, job_id: str, result: dict) -> None:
    await redis.setex(f"tenant:{user_id}:result:{job_id}", config.result_ttl, json.dumps(result))


async def ensure_group(redis: aioredis.Redis, config: Config) -> None:
    try:
        await redis.xgroup_create(f"{config.stream_key}:tenant", config.consumer_group, id="0", mkstream=True)
    except aioredis.ResponseError as exc:
        if not str(exc).startswith("BUSYGROUP"):
            raise


async def consume_jobs(redis: aioredis.Redis, config: Config) -> list[dict]:
    messages = await redis.xreadgroup(
        config.consumer_group,
        config.consumer_name,
        {f"{config.stream_key}:tenant": ">"},
        count=1,
        block=5000,
    )
    if not messages:
        return []
    jobs = []
    for _, entries in messages:
        for msg_id, data in entries:
            jobs.append({"msg_id": msg_id, "data": data})
    return jobs


async def ack_job(redis: aioredis.Redis, config: Config, msg_id: str) -> None:
    await redis.xack(f"{config.stream_key}:tenant", config.consumer_group, msg_id)
