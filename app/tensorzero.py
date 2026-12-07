from dataclasses import dataclass
from decimal import Decimal
import json
from uuid import UUID

import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.config import Config
from app.pool import get_pool
from app.retry import with_retry


@dataclass(frozen=True)
class InferenceContext:
    user_id: str
    session_id: str
    job_id: str


class Usage(BaseModel):
    model_config = ConfigDict(strict=True)

    input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    cost: Decimal | None = Field(default=None, strict=False, ge=0, allow_inf_nan=False)


async def migrate_usage(conn) -> None:
    await conn.execute("""
        CREATE TABLE IF NOT EXISTS tensorzero_usage (
            inference_id UUID PRIMARY KEY,
            user_id TEXT NOT NULL,
            session_id TEXT NOT NULL,
            input_tokens BIGINT,
            output_tokens BIGINT,
            cost_usd NUMERIC
        );
        CREATE INDEX IF NOT EXISTS tensorzero_usage_owner_idx
            ON tensorzero_usage (user_id, session_id)
    """)


async def usage_totals(user_id: str, session_id: str | None) -> dict:
    row = await get_pool().fetchrow("""
        SELECT COUNT(*) AS inferences,
               COALESCE(SUM(input_tokens), 0) AS input_tokens,
               COALESCE(SUM(output_tokens), 0) AS output_tokens,
               COUNT(*) FILTER (WHERE input_tokens IS NULL OR output_tokens IS NULL)
                   AS inferences_without_token_counts,
               SUM(cost_usd) AS known_cost_usd,
               COUNT(*) FILTER (WHERE cost_usd IS NULL) AS inferences_without_cost
        FROM tensorzero_usage
        WHERE user_id = $1 AND ($2::text IS NULL OR session_id = $2)
    """, user_id, session_id)
    return {
        **dict(row),
        "input_tokens": int(row["input_tokens"]),
        "output_tokens": int(row["output_tokens"]),
        "known_cost_usd": str(row["known_cost_usd"]) if row["known_cost_usd"] is not None else None,
    }


async def infer(
    config: Config,
    context: InferenceContext,
    function_name: str,
    stage: str,
    prompt: str,
    *,
    schema: type[BaseModel] | None = None,
) -> str:
    tags = vars(context) | {"stage": stage}
    if schema:
        output_schema = schema.model_json_schema()
        prompt += "\nReturn a JSON object matching this schema:\n" + json.dumps(output_schema)
    payload = {
        "function_name": function_name,
        "input": {"messages": [{"role": "user", "content": prompt}]},
        "tags": tags,
    }
    if schema:
        payload["output_schema"] = output_schema

    async def request():
        async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=5)) as client:
            return await client.post(f"{config.tensorzero_url.rstrip('/')}/inference", json=payload)

    response = await with_retry(request, max_retries=config.llm_max_retries, delay=config.llm_retry_delay)
    # TensorZero has already applied provider fallback for this inference.
    response.raise_for_status()
    data = response.json(parse_float=Decimal)
    usage = Usage.model_validate(data.get("usage") or {})
    await get_pool().execute("""
        INSERT INTO tensorzero_usage (inference_id, user_id, session_id, input_tokens, output_tokens, cost_usd)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (inference_id) DO NOTHING
    """, UUID(data["inference_id"]), tags["user_id"], tags["session_id"],
        usage.input_tokens, usage.output_tokens, usage.cost)
    if schema:
        return data["output"]["raw"]
    return "".join(block["text"] for block in data["content"] if block["type"] == "text")
