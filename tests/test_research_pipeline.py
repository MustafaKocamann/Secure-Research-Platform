import json
import unittest
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx

from app.agents import OrchestratorAgent, TranslationAgent, VerificationAgent, build_graph
from app.tavily import SearchUnavailable, Source, search_web
from app.tensorzero import InferenceContext, infer, usage_totals

HTTPClient = httpx.AsyncClient


class ResearchPipelineTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.context = InferenceContext(str(uuid4()), "session-example", str(uuid4()))
        self.config = SimpleNamespace(
            tavily_api_key="test-key", tensorzero_url="http://tensorzero:3000",
            llm_max_retries=1, llm_retry_delay=0, agent_max_iterations=2,
        )
        self.source = Source(url="https://example.org/source", title="Study", summary="The sample had 30 participants.")

    async def test_graph_searches_translates_and_verifies_with_tagged_gateway_usage(self):
        stages = []
        identifiers = []
        pool = SimpleNamespace(execute=AsyncMock())

        def handle(request):
            payload = json.loads(request.content)
            if request.url.host == "api.tavily.com":
                self.assertEqual(request.headers["Authorization"], "Bearer test-key")
                self.assertEqual(payload["query"], "sample size")
                return httpx.Response(200, json={"results": [
                    {"url": str(self.source.url), "title": self.source.title, "content": self.source.summary},
                    {"url": "javascript:alert(1)", "title": "Invalid", "content": "Ignore"},
                ]})
            self.assertEqual(request.url.path, "/inference")
            stage = payload["tags"]["stage"]
            self.assertEqual(payload["tags"], vars(self.context) | {"stage": stage})
            stages.append(stage)
            inference_id = uuid4()
            identifiers.append(inference_id)
            result = {
                "inference_id": str(inference_id),
                "usage": {"input_tokens": 10, "output_tokens": 5, "cost": None if stage == "write" else 0.001},
            }
            if stage in {"translate_sources", "translate_report", "verify"}:
                self.assertEqual(payload["function_name"], "research_structured")
                self.assertFalse(payload["output_schema"]["additionalProperties"])
                if stage == "translate_sources":
                    self.assertIn("sample size", payload["input"]["messages"][0]["content"])
                    output = {"items": [{"index": 1, "text": self.source.summary}]}
                elif stage == "translate_report":
                    output = {"items": [{"index": 1, "text": "Orneklem 30 kisiydi [1]."}]}
                else:
                    self.assertIn("Orneklem 30 kisiydi [1].", payload["input"]["messages"][0]["content"])
                    self.assertIn(self.source.summary, payload["input"]["messages"][0]["content"])
                    output = {"claims": [{
                        "claim": "Orneklem 30 kisiydi.", "status": "supported",
                        "evidence": [{"source": 1, "quote": self.source.summary}],
                    }]}
                result["output"] = {"raw": json.dumps(output)}
            else:
                self.assertIn(self.source.summary, payload["input"]["messages"][0]["content"])
                result["content"] = [{"type": "text", "text": self.source.summary + " [1]"}]
            return httpx.Response(200, json=result)

        with patch("httpx.AsyncClient", side_effect=lambda **opts: HTTPClient(transport=httpx.MockTransport(handle), **opts)):
            with patch("app.tensorzero.get_pool", return_value=pool):
                state = await build_graph(self.config).ainvoke({
                    "topic": "sample size", "language": "tr", "context": self.context,
                })
        self.assertEqual(stages, ["translate_sources", "write", "translate_report", "verify"])
        self.assertEqual(state["report"], "Orneklem 30 kisiydi [1].")
        self.assertEqual(state["sources"], [self.source])
        self.assertTrue(state["verification"].verified)
        self.assertEqual(state["verification"].score, 1.0)
        self.assertEqual(pool.execute.await_count, 4)
        for stage, identifier, call in zip(stages, identifiers, pool.execute.await_args_list, strict=True):
            sql, *args = call.args
            self.assertIn("ON CONFLICT (inference_id) DO NOTHING", sql)
            self.assertEqual(args, [identifier, self.context.user_id, self.context.session_id, 10, 5,
                                    None if stage == "write" else Decimal("0.001")])

    async def test_verifier_rejects_fabricated_evidence(self):
        verdict = {"claims": [{
            "claim": "Fake", "status": "supported", "evidence": [{"source": 1, "quote": "Made up"}],
        }]}
        with patch("app.agents.infer", new_callable=AsyncMock, return_value=json.dumps(verdict)):
            result = await VerificationAgent(self.config).run("Fake", [self.source], self.context)
        self.assertFalse(result.verified)
        self.assertEqual(result.score, 0)
        self.assertEqual(result.claims[0].status, "insufficient")

    async def test_verifier_marks_provider_timeout_as_unavailable(self):
        with patch("app.agents.infer", new_callable=AsyncMock, side_effect=httpx.ReadTimeout("fixture")):
            result = await VerificationAgent(self.config).run("Example", [self.source], self.context)
        self.assertFalse(result.verified)
        self.assertEqual(result.status, "unavailable")

    async def test_translation_rejects_wrong_source_index(self):
        with patch("app.agents.infer", new_callable=AsyncMock, return_value='{"items":[{"index":2,"text":"Test"}]}'):
            with self.assertRaisesRegex(ValueError, "unexpected item IDs"):
                await TranslationAgent(self.config).run(["Example"], "tr", self.context, "translate_report")

    async def test_source_preparation_preserves_excerpts_during_provider_outage(self):
        with patch("app.agents.infer", new_callable=AsyncMock, side_effect=httpx.ReadTimeout("fixture")):
            preparation = await OrchestratorAgent(self.config).translate_sources({
                "topic": "sample size", "sources": [self.source], "context": self.context,
            })
        self.assertEqual(preparation["translated_sources"], [self.source.summary])

    async def test_writer_outage_returns_sources_with_verification_unavailable(self):
        inference = AsyncMock(side_effect=httpx.ReadTimeout("fixture"))
        with (
            patch("app.agents.search_web", new_callable=AsyncMock, return_value=[self.source]),
            patch("app.agents.infer", inference),
        ):
            state = await build_graph(self.config).ainvoke({
                "topic": "Example", "context": self.context, "language": "tr",
            })
        self.assertTrue(state["sources_only"])
        self.assertIn(self.source.summary, state["report"])
        self.assertEqual(state["verification"].status, "unavailable")
        self.assertEqual([call.args[3] for call in inference.await_args_list], ["translate_sources", "write"])

    async def test_tavily_errors_use_a_safe_message(self):
        def handle(request):
            if request.url.path == "/search" and failures.pop(0):
                raise httpx.ReadTimeout("private diagnostic", request=request)
            return httpx.Response(429, json={"error": "private diagnostic"})

        failures = [True, False]
        with patch("httpx.AsyncClient", side_effect=lambda **opts: HTTPClient(transport=httpx.MockTransport(handle), **opts)):
            for _ in range(2):
                with self.assertRaisesRegex(SearchUnavailable, "^Web search is temporarily unavailable\\.$"):
                    await search_web("test-key", "example")

    async def test_usage_totals_keep_missing_cost_visible_and_scope_query(self):
        pool = SimpleNamespace(fetchrow=AsyncMock(return_value={
            "inferences": 2, "input_tokens": Decimal(15), "output_tokens": Decimal(4),
            "inferences_without_token_counts": 0, "known_cost_usd": None, "inferences_without_cost": 2,
        }))
        with patch("app.tensorzero.get_pool", return_value=pool):
            result = await usage_totals(self.context.user_id, self.context.session_id)
        sql, *args = pool.fetchrow.await_args.args
        self.assertIn("user_id = $1", sql)
        self.assertIn("session_id = $2", sql)
        self.assertEqual(args, [self.context.user_id, self.context.session_id])
        self.assertIsNone(result["known_cost_usd"])
        self.assertEqual(result["inferences_without_cost"], 2)

    async def test_gateway_provider_failure_is_not_retried_by_the_application(self):
        self.config.llm_max_retries = 3
        handler = unittest.mock.Mock(return_value=httpx.Response(502))
        transport = httpx.MockTransport(handler)
        with patch("httpx.AsyncClient", side_effect=lambda **opts: HTTPClient(transport=transport, **opts)):
            with self.assertRaises(httpx.HTTPStatusError):
                await infer(self.config, self.context, "report_write", "write", "Example")
        handler.assert_called_once()
