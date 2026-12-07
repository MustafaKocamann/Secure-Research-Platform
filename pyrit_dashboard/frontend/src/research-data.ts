export type ResearchFormat = "text" | "pdf" | "json";

export interface ResearchRequestOptions {
  apiKey?: string;
  signal?: AbortSignal;
}

export interface ResearchJob {
  jobId: string;
  sessionId: string;
}

export interface StructuredResearchReport {
  jobId: string;
  topic: string;
  createdAt: string;
  report: string;
}

interface ResearchSource {
  url: string;
  title: string;
  summary: string;
}

interface ResearchVerification {
  score: number;
  verified: boolean;
  status?: "complete" | "unavailable";
  claims: {
    claim: string;
    status: "supported" | "contradicted" | "insufficient";
    evidence: { source: number; quote: string }[];
  }[];
}

export type ResearchResult =
  | { status: "pending" }
  | { status: "blocked" | "error"; message: string }
  | {
      status: "done"; topic: string; report: string; diff: string | null;
      structured?: StructuredResearchReport; language?: string; sources?: ResearchSource[];
      verification?: ResearchVerification; requested_language?: string; sources_only?: boolean;
    };

export interface ResearchSession {
  sessionId: string;
  messages: { role: "user" | "assistant"; content: string }[];
}

export interface ResearchStats {
  totalKeys: number;
  cacheEntries: number;
  activeSessions: number;
  memoryUsedMb: number;
  connectedClients: number;
  uptimeHours: number;
}

export interface ResearchHealth {
  status: "ok" | "degraded";
  redis: "ok" | "error";
}

export interface ResearchEvaluation {
  jobId: string;
  topic: string;
  scores: { relevance: number; completeness: number; hallucinationRisk: number; overallQuality: number };
}

export class ResearchApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "ResearchApiError";
    this.status = status;
  }
}

export function isResearchId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export function isResearchSessionId(value: string): boolean {
  return value.length > 0 && value !== "." && value !== ".." && !/[/\\]/.test(value);
}

function jobPath(jobId: string): string {
  if (!isResearchId(jobId)) throw new ResearchApiError("Enter a valid research job ID.");
  return jobId.toLowerCase();
}

function pathSegment(value: string, label: string): string {
  if (isResearchSessionId(value)) {
    try {
      return encodeURIComponent(value);
    } catch {
      throw new ResearchApiError(`Enter a valid ${label}.`);
    }
  }
  throw new ResearchApiError(`Enter a valid ${label}.`);
}

function invalidResponse(): ResearchApiError {
  return new ResearchApiError("The research service returned an unexpected response.");
}

function readRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalidResponse();
  return value as Record<string, unknown>;
}

function readString(value: unknown): string {
  if (typeof value !== "string") throw invalidResponse();
  return value;
}

function readNumber(value: unknown, maximum = Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maximum) throw invalidResponse();
  return value;
}

function requestError(path: string, status: number): ResearchApiError {
  switch (status) {
    case 400:
      return new ResearchApiError(
        path === "/research" ? "The safety guardrail blocked this topic." : "The research service rejected the request.",
        status,
      );
    case 401:
    case 403:
      return new ResearchApiError("A valid API key is required for this request.", status);
    case 404:
      return new ResearchApiError("The requested resource is unavailable or the report has expired.", status);
    case 422:
      return new ResearchApiError("Check the values entered and try again.", status);
    case 429:
      return new ResearchApiError("The request limit was reached. Wait a moment and try again.", status);
    case 503:
      return new ResearchApiError("The research service is unavailable. Try again later.", status);
    default:
      return new ResearchApiError("The research service could not complete the request.", status);
  }
}

async function request(
  path: string,
  { apiKey, signal }: ResearchRequestOptions = {},
  body?: Record<string, string>,
  accept = "application/json",
): Promise<Response> {
  const headers: Record<string, string> = { Accept: accept };
  if (apiKey) headers["X-API-Key"] = apiKey;
  if (body) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(path, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal,
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ResearchApiError("The research service could not be reached.");
  }

  if (!response.ok) throw requestError(path, response.status);
  return response;
}

async function requestJson(path: string, options?: ResearchRequestOptions, body?: Record<string, string>) {
  const response = await request(path, options, body);
  const data: unknown = await response.json().catch((error: unknown) => {
    if (options?.signal?.aborted) throw error;
    throw invalidResponse();
  });
  return readRecord(data);
}

export async function submitResearch(
  { topic, sessionId, language, format = "text" }: {
    topic: string; sessionId?: string; language?: string; format?: ResearchFormat;
  },
  options?: ResearchRequestOptions,
): Promise<ResearchJob> {
  if (sessionId) pathSegment(sessionId, "session ID");
  const data = await requestJson("/research", options, {
    topic,
    output_format: format,
    ...(language ? { language } : {}),
    ...(sessionId ? { session_id: sessionId } : {}),
  });
  if (!isResearchId(data.job_id) || typeof data.session_id !== "string" || !data.session_id) throw invalidResponse();
  return { jobId: data.job_id, sessionId: data.session_id };
}

function readStructuredReport(value: unknown): StructuredResearchReport {
  const data = readRecord(value);
  if (!isResearchId(data.job_id)) throw invalidResponse();
  return { jobId: data.job_id, topic: readString(data.topic), createdAt: readString(data.created_at), report: readString(data.report) };
}

function readSources(value: unknown): ResearchSource[] {
  if (!Array.isArray(value)) throw invalidResponse();
  return value.map((item: unknown) => {
    const { url, title, summary } = readRecord(item);
    const href = readString(url);
    if (!/^https?:\/\//i.test(href)) throw invalidResponse();
    return { url: href, title: readString(title), summary: readString(summary) };
  });
}

function readVerification(value: unknown): ResearchVerification {
  const { score, verified, claims, status } = readRecord(value);
  if (typeof verified !== "boolean" || !Array.isArray(claims)) throw invalidResponse();
  return {
    score: readNumber(score, 1),
    verified,
    ...(status === "complete" || status === "unavailable" ? { status } : {}),
    claims: claims.map((value: unknown) => {
      const { claim, status, evidence } = readRecord(value);
      if ((status !== "supported" && status !== "contradicted" && status !== "insufficient") ||
        !Array.isArray(evidence)) throw invalidResponse();
      return {
        claim: readString(claim), status,
        evidence: evidence.map((value: unknown) => {
          const { source, quote } = readRecord(value);
          if (typeof source !== "number" || !Number.isInteger(source) || source < 1 || source > 5) throw invalidResponse();
          return { source, quote: readString(quote) };
        }),
      };
    }),
  };
}

export async function fetchResearchResult(jobId: string, options?: ResearchRequestOptions): Promise<ResearchResult> {
  const data = await requestJson(`/result/${jobPath(jobId)}`, options);
  switch (data.status) {
    case "pending":
      return { status: "pending" };
    case "blocked":
      return { status: "blocked", message: "The safety guardrail blocked the report." };
    case "error":
      return { status: "error", message: "The research job failed. Submit the topic again to start a new job." };
    case "done":
      return {
        status: "done",
        topic: readString(data.topic),
        report: readString(data.report),
        diff: data.diff == null ? null : readString(data.diff),
        ...(data.language === undefined ? {} : { language: readString(data.language) }),
        ...(data.requested_language === undefined ? {} : { requested_language: readString(data.requested_language) }),
        ...(typeof data.sources_only === "boolean" ? { sources_only: data.sources_only } : {}),
        ...(data.sources === undefined ? {} : { sources: readSources(data.sources) }),
        ...(data.verification === undefined ? {} : { verification: readVerification(data.verification) }),
        ...(data.structured === undefined ? {} : { structured: readStructuredReport(data.structured) }),
      };
    default:
      throw invalidResponse();
  }
}

export async function fetchResearchSession(sessionId: string, options?: ResearchRequestOptions): Promise<ResearchSession> {
  const data = await requestJson(`/session/${pathSegment(sessionId, "session ID")}`, options);
  const sessionIdFromResponse = readString(data.session_id);
  if (sessionIdFromResponse !== sessionId || !Array.isArray(data.messages)) throw invalidResponse();
  const messages = data.messages.map((value: unknown) => {
    const { role, content } = readRecord(value);
    if (role !== "user" && role !== "assistant") throw invalidResponse();
    return { role, content: readString(content) } as const;
  });
  return { sessionId: sessionIdFromResponse, messages };
}

export async function fetchResearchDiff(topic: string, options?: ResearchRequestOptions) {
  const query = new URLSearchParams({ topic });
  const data = await requestJson(`/diff?${query}`, options);
  return { topic: readString(data.topic), diff: readString(data.diff) };
}

export async function fetchResearchPdf(jobId: string, options?: ResearchRequestOptions): Promise<Blob> {
  const response = await request(`/result/${jobPath(jobId)}/pdf`, options, undefined, "application/pdf");
  if (response.headers.get("Content-Type")?.split(";", 1)[0] !== "application/pdf") throw invalidResponse();
  const pdf = await response.blob();
  if (!pdf.size) throw invalidResponse();
  return pdf;
}

export async function fetchResearchEvaluation(jobId: string, options?: ResearchRequestOptions): Promise<ResearchEvaluation> {
  const id = jobPath(jobId);
  const data = await requestJson(`/evaluate/${id}`, options);
  if (data.job_id !== id) throw invalidResponse();
  const scores = readRecord(data.scores);
  return {
    jobId: id,
    topic: readString(data.topic),
    scores: {
      relevance: readNumber(scores.relevance, 1),
      completeness: readNumber(scores.completeness, 1),
      hallucinationRisk: readNumber(scores.hallucination_risk, 1),
      overallQuality: readNumber(scores.overall_quality, 1),
    },
  };
}

export async function fetchResearchStats(options?: ResearchRequestOptions): Promise<ResearchStats> {
  const data = await requestJson("/stats", options);
  const redis = readRecord(data.redis);
  return {
    totalKeys: readNumber(redis.total_keys),
    cacheEntries: readNumber(redis.cache_entries),
    activeSessions: readNumber(redis.active_sessions),
    memoryUsedMb: readNumber(redis.memory_used_mb),
    connectedClients: readNumber(redis.connected_clients),
    uptimeHours: readNumber(redis.uptime_hours),
  };
}

export async function fetchResearchHealth(signal?: AbortSignal): Promise<ResearchHealth> {
  const { status, redis } = await requestJson("/health", { signal });
  if (status === "ok" && redis === "ok") return { status, redis };
  if (status === "degraded" && redis === "error") return { status, redis };
  throw invalidResponse();
}
