import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchResearchDiff,
  fetchResearchEvaluation,
  fetchResearchHealth,
  fetchResearchPdf,
  fetchResearchResult,
  fetchResearchSession,
  fetchResearchStats,
  isResearchSessionId,
  submitResearch,
} from "./research-data.ts";

const jobId = "12345678-1234-4123-9123-123456789abc";
const sessionId = "earlier session #1";
const topic = "Review data retention";

function json(data, status = 200) {
  return globalThis.Response.json(data, { status });
}

test("submits research through the existing authenticated API contract", async ({ mock }) => {
  const { signal } = new globalThis.AbortController();
  const fetchMock = mock.method(globalThis, "fetch", async () => json({ job_id: jobId, session_id: sessionId }));

  const job = await submitResearch({ topic, sessionId, format: "json" }, { apiKey: "test-key", signal });

  assert.deepEqual(job, { jobId, sessionId });
  const [path, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(path, "/research");
  assert.deepEqual(options, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-API-Key": "test-key" },
    body: JSON.stringify({ topic, output_format: "json", session_id: sessionId }),
    signal,
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
  });
});

test("reads pending and completed job states and discards unused response fields", async ({ mock }) => {
  const report = "## Executive Summary\nResearch findings";
  const createdAt = "2026-12-06T12:00:00";
  const responses = [
    { status: "pending" },
    {
      status: "done", topic, report, diff: null, pdf_base64: "ignored",
      structured: { job_id: jobId, topic, created_at: createdAt, report, provider: "ignored" },
    },
  ];
  mock.method(globalThis, "fetch", async (path) => {
    assert.equal(path, `/result/${jobId}`);
    return json(responses.shift());
  });

  assert.deepEqual(await fetchResearchResult(jobId), { status: "pending" });
  assert.deepEqual(await fetchResearchResult(jobId.toUpperCase()), {
    status: "done", topic, report, diff: null, structured: { jobId, topic, createdAt, report },
  });
});

test("sanitizes HTTP and job error responses", async ({ mock }) => {
  const responses = [
    json({ detail: "private details" }, 401),
    json({ detail: "private details" }, 429),
    json({ detail: "private details" }, 400),
    json({ status: "blocked", error: "private details" }),
    json({ status: "error", error: "private details" }),
  ];
  mock.method(globalThis, "fetch", async () => responses.shift());

  await assert.rejects(fetchResearchStats(), { name: "ResearchApiError", status: 401, message: "A valid API key is required for this request." });
  await assert.rejects(submitResearch({ topic }), { name: "ResearchApiError", status: 429 });
  await assert.rejects(submitResearch({ topic }), { name: "ResearchApiError", status: 400, message: "The safety guardrail blocked this topic." });
  assert.deepEqual(await fetchResearchResult(jobId), { status: "blocked", message: "The safety guardrail blocked the report." });
  assert.deepEqual(await fetchResearchResult(jobId), { status: "error", message: "The research job failed. Submit the topic again to start a new job." });
});

test("validates IDs and encodes comparison topics in the query string", async ({ mock }) => {
  const comparisonTopic = "CI/CD & Sürüm + #1";
  const responses = [
    { session_id: sessionId, messages: [{ role: "user", content: topic, internal: "ignored" }] },
    { topic: comparisonTopic, diff: "No previous report found." },
  ];
  const fetchMock = mock.method(globalThis, "fetch", async () => json(responses.shift()));

  assert.ok(isResearchSessionId(sessionId));
  await assert.rejects(fetchResearchSession(".."), /session ID/);
  await assert.rejects(submitResearch({ topic, sessionId: "a/b" }), /session ID/);
  await assert.rejects(fetchResearchResult("not-a-job-id"), /job ID/);
  assert.deepEqual(await fetchResearchSession(sessionId), { sessionId, messages: [{ role: "user", content: topic }] });
  assert.deepEqual(await fetchResearchDiff(comparisonTopic), { topic: comparisonTopic, diff: "No previous report found." });
  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [path] }) => path), [
    `/session/${encodeURIComponent(sessionId)}`, "/diff?topic=CI%2FCD+%26+S%C3%BCr%C3%BCm+%2B+%231",
  ]);
});

test("reads public health, Redis statistics, quality scores and PDF without exposing extra fields", async ({ mock }) => {
  const responses = [
    json({ status: "degraded", redis: "error" }),
    json({ redis: { total_keys: 18, cache_entries: 4, active_sessions: 2, memory_used_mb: 2.75, connected_clients: 3, uptime_hours: 4.5 }, tensorzero_url: "ignored", guardrail_id: "ignored" }),
    json({ job_id: jobId, topic, scores: { relevance: 0.8, completeness: 1, hallucination_risk: 0.2, overall_quality: 0.9 } }),
    new globalThis.Response("%PDF-1.7", { headers: { "Content-Type": "application/pdf" } }),
  ];
  const fetchMock = mock.method(globalThis, "fetch", async () => responses.shift());

  assert.deepEqual(await fetchResearchHealth(), { status: "degraded", redis: "error" });
  assert.deepEqual(await fetchResearchStats({ apiKey: "test-key" }), {
    totalKeys: 18, cacheEntries: 4, activeSessions: 2, memoryUsedMb: 2.75, connectedClients: 3, uptimeHours: 4.5,
  });
  assert.deepEqual(await fetchResearchEvaluation(jobId, { apiKey: "test-key" }), {
    jobId, topic, scores: { relevance: 0.8, completeness: 1, hallucinationRisk: 0.2, overallQuality: 0.9 },
  });
  const pdf = await fetchResearchPdf(jobId, { apiKey: "test-key" });
  assert.equal(pdf.type, "application/pdf");
  assert.equal(await pdf.text(), "%PDF-1.7");
  assert.deepEqual(fetchMock.mock.calls.map(({ arguments: [path] }) => path), [
    "/health", "/stats", `/evaluate/${jobId}`, `/result/${jobId}/pdf`,
  ]);
  assert.deepEqual(fetchMock.mock.calls[0].arguments[1].headers, { Accept: "application/json" });
  assert.deepEqual(fetchMock.mock.calls[3].arguments[1].headers, { Accept: "application/pdf", "X-API-Key": "test-key" });
});

test("rejects invalid response shapes and preserves an aborted request", async ({ mock }) => {
  const { signal } = new globalThis.AbortController();
  const abort = new globalThis.AbortController();
  const fetchMock = mock.method(globalThis, "fetch", async () => json({ status: "done", topic, report: 5 }));
  await assert.rejects(fetchResearchResult(jobId, { signal }), /unexpected response/);
  fetchMock.mock.mockImplementation(async (_, options) => options.signal.throwIfAborted());
  abort.abort();
  await assert.rejects(fetchResearchResult(jobId, { signal: abort.signal }), { name: "AbortError" });
});
