import asyncio
import hashlib
import json
import numpy as np
import redis.asyncio as aioredis
from app.config import Config
from app.embeddings import embed

_CACHE_PREFIX = "semantic:"
_EMB_PREFIX = "emb:"


def _cosine_similarity(a: list, b: list) -> float:
    va, vb = np.array(a), np.array(b)
    return float(np.dot(va, vb) / (np.linalg.norm(va) * np.linalg.norm(vb)))


async def cache_get(redis: aioredis.Redis, config: Config, user_id: str, query: str) -> str | None:
    prefix = f"tenant:{user_id}:"
    query_emb = await asyncio.to_thread(embed, query)
    async for key in redis.scan_iter(f"{prefix}{_EMB_PREFIX}*"):
        value = await redis.get(key)
        if value is None:
            continue
        stored_emb = json.loads(value)
        if _cosine_similarity(query_emb, stored_emb) >= config.cache_similarity_threshold:
            cache_key = f"{prefix}{_CACHE_PREFIX}{key.removeprefix(prefix + _EMB_PREFIX)}"
            return await redis.get(cache_key)
    return None


async def cache_set(redis: aioredis.Redis, config: Config, user_id: str, query: str, result: str) -> None:
    key = f"tenant:{user_id}:"
    suffix = hashlib.sha256(query.encode()).hexdigest()
    embedding = await asyncio.to_thread(embed, query)
    async with redis.pipeline() as transaction:
        transaction.setex(f"{key}{_CACHE_PREFIX}{suffix}", config.cache_ttl, result)
        transaction.setex(f"{key}{_EMB_PREFIX}{suffix}", config.cache_ttl, json.dumps(embedding))
        await transaction.execute()
