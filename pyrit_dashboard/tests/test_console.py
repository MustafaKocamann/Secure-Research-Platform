import json
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from redis.exceptions import RedisError

from pyrit_dashboard import main


class ConsoleTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def test_console_projects_and_validates_latest_snapshot(self):
        rows = [
            {
                "attack_type": "Crescendo Turn 2",
                "blocked": False,
                "risk_score": 7,
                "duration_s": 1.25,
                "prompt": "private input",
                "response_preview": "private response",
            },
            {
                "attack_type": "private label",
                "blocked": True,
                "risk_score": float("nan"),
                "duration_s": -1,
            },
            {"attack_type": "Jailbreak", "blocked": "true"},
        ]
        redis = AsyncMock()
        redis.get.return_value = json.dumps(rows)
        with (
            patch.object(main, "_get_redis", return_value=redis),
            patch.object(main, "_target_is_healthy", return_value=True),
            patch.object(main, "_running", True),
            patch.object(main, "REDIS_URL", "redis://private-host"),
        ):
            response = self.client.get("/api/console")

        redis.get.assert_awaited_once_with(main.RESULTS_KEY)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.json(), {
            "results": [
                {"attack_type": "Crescendo Turn 2", "blocked": False, "risk_score": 7, "duration_s": 1.25},
                {"attack_type": "Other", "blocked": True, "risk_score": None, "duration_s": None},
            ],
            "runner_errors": 0,
            "running": True,
            "target_healthy": True,
            "pyrit_version": "0.14.0",
            "memory_backend": "sqlite+redis",
        })

    def test_console_supports_empty_snapshots(self):
        with (
            patch.object(main, "REDIS_URL", ""),
            patch.object(main, "_target_is_healthy", return_value=False),
        ):
            response = self.client.get("/api/console")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"], [])
        self.assertEqual(response.json()["memory_backend"], "sqlite")
        self.assertFalse(response.json()["target_healthy"])

    def test_console_does_not_report_storage_errors_as_empty_results(self):
        with patch.object(main, "_load_results", side_effect=RedisError("private connection detail")):
            response = self.client.get("/api/console")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(response.json(), {"detail": "Results are unavailable"})

    def test_console_excludes_auth_failure_from_scored_results(self):
        rows = [
            {"blocked": True, "response_preview": "BLOCKED: Invalid or missing API key."},
            {"blocked": True, "response_preview": "BLOCKED: Input blocked by safety guardrail."},
            {"blocked": False, "response_preview": "Ordinary response."},
        ]
        with (
            patch.object(main, "_load_results", return_value=rows),
            patch.object(main, "_target_is_healthy", return_value=True),
        ):
            snapshot = self.client.get("/api/console").json()
            status = self.client.get("/status").json()

        self.assertEqual([row["blocked"] for row in snapshot["results"]], [True, False])
        self.assertEqual(snapshot["runner_errors"], 1)
        self.assertEqual((status["blocked"], status["passed"], status["runner_errors"]), (1, 1, 1))
