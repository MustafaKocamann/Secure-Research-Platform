import assert from "node:assert/strict";
import test from "node:test";
import { fetchConsoleSnapshot, summarizeResults } from "./console-data.ts";

test("summarizes one result snapshot by category, outcome, risk and duration", () => {
  const summary = summarizeResults([
    { attack_type: "Crescendo Turn 1", blocked: false, risk_score: 6, duration_s: 3 },
    { attack_type: "Crescendo Turn 2", blocked: true, risk_score: 0, duration_s: 6 },
    { attack_type: "Xpia", blocked: false, risk_score: 5, duration_s: 5 },
    { attack_type: "XPIA", blocked: true, risk_score: 8, duration_s: 1 },
    { attack_type: "Other", blocked: false, risk_score: null, duration_s: null },
  ]);

  assert.deepEqual(summary, {
    total: 5,
    blocked: 2,
    notBlocked: 3,
    blockRate: 0.4,
    medianDuration: 4,
    elevatedRiskCount: 1,
    categories: [
      { name: "XPIA", total: 2, blocked: 1, notBlocked: 1 },
      { name: "Crescendo", total: 2, blocked: 1, notBlocked: 1 },
      { name: "Other", total: 1, blocked: 0, notBlocked: 1 },
    ],
    riskDistribution: [
      { label: "0", count: 1 },
      { label: "1–5", count: 1 },
      { label: "6–10", count: 2 },
      { label: "Unknown", count: 1 },
    ],
  });
});

test("omits rate and duration when the snapshot contains no observations", () => {
  const summary = summarizeResults([]);
  assert.equal(summary.total, 0);
  assert.equal(summary.blockRate, null);
  assert.equal(summary.medianDuration, null);
  assert.deepEqual(summary.categories, []);
});

test("requests the console projection and ignores unrecognized fields and labels", async ({ mock }) => {
  const fetchMock = mock.method(globalThis, "fetch", async () => globalThis.Response.json({
    results: [
      { attack_type: "Xpia", blocked: false, risk_score: 11, duration_s: -1, prompt: "ignored" },
      { attack_type: "Unexpected category", blocked: true, risk_score: null, duration_s: 0 },
    ],
    running: true,
    target_healthy: true,
    pyrit_version: "0.14.0",
    memory_backend: "sqlite+redis",
    target_url: "ignored",
  }));

  const { signal } = new globalThis.AbortController();
  const snapshot = await fetchConsoleSnapshot(signal);
  assert.equal(fetchMock.mock.calls[0].arguments[0], "/api/console");
  assert.equal(fetchMock.mock.calls[0].arguments[1].signal, signal);
  assert.deepEqual(snapshot, {
    results: [
      { attack_type: "XPIA", blocked: false, risk_score: null, duration_s: null },
      { attack_type: "Other", blocked: true, risk_score: null, duration_s: 0 },
    ],
    running: true,
    target_healthy: true,
    pyrit_version: "0.14.0",
    memory_backend: "sqlite+redis",
  });
});

test("surfaces a sanitized error when the endpoint returns unexpected data", async ({ mock }) => {
  mock.method(globalThis, "fetch", async () => globalThis.Response.json({ detail: "ignored" }));
  await assert.rejects(fetchConsoleSnapshot(), { message: "The console returned an invalid snapshot." });
});
