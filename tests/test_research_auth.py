import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app


class KeyStore:
    def __init__(self):
        self.hashes = {}

    async def execute(self, sql, user_id, digest):
        assert "INSERT INTO research_users" in sql
        self.hashes[user_id] = digest

    async def fetchval(self, sql, user_id, *args):
        if sql.startswith("SELECT"):
            return self.hashes.get(user_id)
        if user_id not in self.hashes:
            return None
        replacement, current = args if len(args) == 2 else (None, args[0])
        if current is not None and self.hashes[user_id] != current:
            return None
        self.hashes[user_id] = replacement
        return user_id


class ResearchAuthTests(unittest.TestCase):
    def setUp(self):
        self.store = KeyStore()
        self.admin = {"X-API-Key": "test-admin"}
        self.client = TestClient(app)
        self.enterContext(patch.object(app.state, "config", SimpleNamespace(api_key="test-admin"), create=True))
        self.enterContext(patch("app.auth.get_pool", return_value=self.store))

    def issue(self):
        response = self.client.post("/auth/users", headers=self.admin)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        user = response.json()
        return user["user_id"], {"X-API-Key": user["api_key"]}

    def test_key_lifecycle_and_owner_controls(self):
        self.assertEqual(self.client.get("/auth/me").status_code, 401)
        self.assertEqual(self.client.post("/auth/users").status_code, 401)
        user, key = self.issue()
        other, other_key = self.issue()
        self.assertNotEqual(key, other_key)
        self.assertTrue(all(isinstance(value, bytes) and len(value) == 32 for value in self.store.hashes.values()))
        self.assertEqual(self.client.post("/auth/users", headers=key).status_code, 403)
        self.assertEqual(self.client.get("/auth/me", headers=key).json(), {"user_id": user})
        self.assertEqual(self.client.post(f"/auth/users/{other}/rotate", headers=key).status_code, 404)
        self.assertEqual(self.client.post(f"/auth/users/{other}/revoke", headers=key).status_code, 404)
        response = self.client.post(f"/auth/users/{user}/rotate", headers=key)
        self.assertEqual(response.status_code, 200)
        rotated = {"X-API-Key": response.json()["api_key"]}
        self.assertEqual(self.client.get("/auth/me", headers=key).status_code, 401)
        self.assertEqual(self.client.get("/auth/me", headers=rotated).status_code, 200)
        self.assertEqual(self.client.post(f"/auth/users/{user}/revoke", headers=rotated).status_code, 204)
        self.assertEqual(self.client.get("/auth/me", headers=rotated).status_code, 401)
        self.assertEqual(self.client.get("/auth/me", headers=other_key).status_code, 200)

    def test_results_sessions_diffs_and_usage_are_scoped_by_authenticated_user(self):
        user, key = self.issue()
        _, other_key = self.issue()
        job = uuid4()
        values = {
            f"tenant:{user}:result:{job}": json.dumps({"status": "done", "report": "private"}),
            f"result:{job}": json.dumps({"status": "done", "report": "legacy"}),
        }
        histories = {f"tenant:{user}:session:same": [json.dumps({"role": "user", "content": "private"})]}
        redis = SimpleNamespace(
            get=AsyncMock(side_effect=values.get),
            lrange=AsyncMock(side_effect=lambda name, *_: histories.get(name, [])),
        )
        async def get_diff(owner, _):
            return "private" if owner == user else None

        async def get_usage(owner, session):
            return {"inferences": int(owner == user and session == "same")}

        with (
            patch("app.main.redis_client", redis),
            patch("app.main.ltm_diff", side_effect=get_diff),
            patch("app.main.usage_totals", side_effect=get_usage),
            patch("app.main.config", SimpleNamespace(rate_limit_requests=10), create=True),
        ):
            redis.incr = AsyncMock(return_value=2)
            self.assertEqual(self.client.get(f"/result/{job}", headers=key).json()["report"], "private")
            self.assertEqual(self.client.get(f"/result/{job}", headers=other_key).json(), {"status": "pending"})
            self.assertEqual(self.client.get(f"/result/{job}", headers=self.admin).json()["report"], "legacy")
            self.assertEqual(self.client.get(f"/result/{job}/pdf", headers=other_key).status_code, 404)
            self.assertEqual(self.client.get(f"/evaluate/{job}", headers=other_key).status_code, 404)
            self.assertEqual(self.client.get("/session/same", headers=key).json()["messages"][0]["content"], "private")
            self.assertEqual(self.client.get("/session/same", headers=other_key).json()["messages"], [])
            self.assertEqual(self.client.get("/diff?topic=sample", headers=key).json()["diff"], "private")
            self.assertEqual(self.client.get("/diff?topic=sample", headers=other_key).json()["diff"], "No previous report found.")
            self.assertEqual(self.client.get("/usage?session_id=same", headers=key).json()["inferences"], 1)
            self.assertEqual(self.client.get("/usage?session_id=same", headers=other_key).json()["inferences"], 0)
            self.assertEqual(self.client.get("/usage", headers={"X-API-Key": "wrong"}).status_code, 401)

    def test_missing_search_configuration_rejects_jobs_before_queueing(self):
        _, key = self.issue()
        redis = SimpleNamespace(incr=AsyncMock(return_value=2))
        with (
            patch("app.main.redis_client", redis),
            patch("app.main.config", SimpleNamespace(tavily_api_key="", rate_limit_requests=10), create=True),
            patch("app.main.push_job") as queue,
        ):
            for path, request in (("/research", {"topic": "Mars"}), ("/run-evaluation", {"topics": ["Mars"]})):
                response = self.client.post(path, headers=key, json=request)
                self.assertEqual(response.status_code, 503)
            queue.assert_not_called()
