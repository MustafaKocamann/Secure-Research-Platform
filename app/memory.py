import difflib
import json
import asyncio
import redis.asyncio as aioredis
from app.config import Config
from app.embeddings import embed
from app.pool import get_pool
from app.auth import LEGACY_USER, migrate_auth
from app.tensorzero import migrate_usage

async def session_add(redis: aioredis.Redis, config: Config, user_id: str, session_id: str, role: str, content: str) -> None:
    key = f"tenant:{user_id}:session:{session_id}"
    async with redis.pipeline() as transaction:
        transaction.rpush(key, json.dumps({"role": role, "content": content}))
        transaction.ltrim(key, -config.session_max_messages, -1)
        transaction.expire(key, config.session_ttl)
        await transaction.execute()


async def session_get(redis: aioredis.Redis, user_id: str, session_id: str) -> list[dict]:
    messages = await redis.lrange(f"tenant:{user_id}:session:{session_id}", 0, -1)
    if user_id == LEGACY_USER:
        messages = await redis.lrange(f"session:{session_id}", 0, -1) + messages
    return [json.loads(m) for m in messages]


async def db_migrate() -> None:
    pool = get_pool()
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock(67149435)")
        await conn.execute("CREATE EXTENSION IF NOT EXISTS vector")
        await conn.execute("""
            CREATE TABLE IF NOT EXISTS reports (
                id         TEXT PRIMARY KEY,
                topic      TEXT NOT NULL,
                report     TEXT NOT NULL,
                embedding  vector(1024),
                created_at TIMESTAMP NOT NULL DEFAULT NOW()
            )
        """)
        await conn.execute("""
            CREATE TABLE IF NOT EXISTS research_reports (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                topic TEXT NOT NULL,
                report TEXT NOT NULL,
                embedding vector(1024),
                created_at TIMESTAMP NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS research_reports_owner_topic_idx
                ON research_reports (user_id, topic, created_at DESC);
            CREATE OR REPLACE VIEW research_report_history AS
                SELECT id, user_id, topic, report, embedding, created_at FROM research_reports
                UNION ALL
                SELECT id, 'legacy'::text, topic, report, embedding, created_at FROM reports
        """)
        await migrate_auth(conn)
        await migrate_usage(conn)


async def ltm_store(user_id: str, topic: str, report: str, report_id: str) -> None:
    embedding = await asyncio.to_thread(embed, topic)
    pool = get_pool()
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO research_reports (id, user_id, topic, report, embedding)
            VALUES ($1, $2, $3, $4, $5::text::vector)
            ON CONFLICT (id) DO NOTHING
            """,
            report_id, user_id, topic, report, str(embedding),
        )


async def ltm_search(config: Config, user_id: str, topic: str) -> dict | None:
    embedding = await asyncio.to_thread(embed, topic)
    pool = get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, topic, report, created_at,
                   1 - (embedding <=> $1::text::vector) AS similarity
            FROM research_report_history
            WHERE user_id = $4
              AND created_at > NOW() - ($2 || ' days')::INTERVAL
              AND 1 - (embedding <=> $1::text::vector) > $3
            ORDER BY similarity DESC LIMIT 1
            """,
            str(embedding), str(config.ltm_days), config.ltm_threshold, user_id,
        )
        return dict(row) if row else None


async def ltm_search_related(config: Config, user_id: str, topic: str) -> str | None:
    """
    Finds a related (but not identical) previous report to use as reference context
    for the writer agent. Uses a lower threshold than ltm_search so it finds
    nearby topics rather than exact matches.
    """
    embedding = await asyncio.to_thread(embed, topic)
    pool = get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT report FROM research_report_history
            WHERE user_id = $3 AND 1 - (embedding <=> $1::text::vector) BETWEEN 0.5 AND $2
            ORDER BY created_at DESC LIMIT 1
            """,
            str(embedding), config.ltm_threshold - 0.01, user_id,
        )
        return row["report"] if row else None


async def ltm_diff(user_id: str, topic: str) -> str | None:
    pool = get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            WITH latest AS (
                SELECT id, report, created_at FROM research_report_history
                WHERE topic = $1 AND user_id = $2
                ORDER BY created_at DESC, id DESC LIMIT 1
            ),
            previous AS (
                SELECT id, report, created_at FROM research_report_history
                WHERE topic = $1 AND user_id = $2 AND report <> (SELECT report FROM latest)
                ORDER BY created_at DESC, id DESC LIMIT 1
            )
            SELECT id, report, created_at FROM latest
            UNION ALL
            SELECT id, report, created_at FROM previous
            ORDER BY created_at DESC, id DESC
            """,
            topic, user_id,
        )
    if len(rows) < 2:
        return None

    latest, previous = rows
    return "\n".join(difflib.unified_diff(
        previous["report"].split("\n"),
        latest["report"].split("\n"),
        fromfile=f"previous ({previous['created_at'].date()})",
        tofile=f"latest ({latest['created_at'].date()})",
        lineterm="",
    ))
