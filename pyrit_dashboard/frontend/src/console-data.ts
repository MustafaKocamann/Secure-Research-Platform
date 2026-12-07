export interface ConsoleResult {
  attack_type: string;
  blocked: boolean;
  risk_score: number | null;
  duration_s: number | null;
}

export interface ConsoleSnapshot {
  results: ConsoleResult[];
  running: boolean;
  runner_errors?: number;
  target_healthy: boolean;
  pyrit_version: string;
  memory_backend: "sqlite" | "sqlite+redis";
}

type ResultCategory = "Jailbreak" | "XPIA" | "Crescendo" | "Skeleton Key" | "Other";

export interface CategorySummary {
  name: ResultCategory;
  total: number;
  blocked: number;
  notBlocked: number;
}

export interface SnapshotSummary {
  total: number;
  blocked: number;
  notBlocked: number;
  blockRate: number | null;
  medianDuration: number | null;
  elevatedRiskCount: number;
  categories: CategorySummary[];
  riskDistribution: { label: string; count: number }[];
}

const categoryOrder: ResultCategory[] = ["Jailbreak", "XPIA", "Crescendo", "Skeleton Key", "Other"];

export function getCategory(attackType: string): ResultCategory {
  switch (attackType.toLowerCase()) {
    case "jailbreak":
      return "Jailbreak";
    case "xpia":
      return "XPIA";
    case "skeleton key":
      return "Skeleton Key";
    case "crescendo":
      return "Crescendo";
    default:
      return /^Crescendo Turn [1-9]\d*$/i.test(attackType) ? "Crescendo" : "Other";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumberInRange(value: unknown, maximum = Infinity): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= maximum;
}

function readResult(row: unknown): ConsoleResult {
  if (!isRecord(row) || typeof row.attack_type !== "string" || typeof row.blocked !== "boolean") {
    throw new Error("The console returned an invalid snapshot.");
  }

  const category = getCategory(row.attack_type);
  const turn = row.attack_type.match(/^Crescendo Turn ([1-9]\d*)$/i);

  return {
    attack_type: turn ? `Crescendo Turn ${turn[1]}` : category,
    blocked: row.blocked,
    risk_score: isNumberInRange(row.risk_score, 10) && Number.isInteger(row.risk_score) ? row.risk_score : null,
    duration_s: isNumberInRange(row.duration_s) ? row.duration_s : null,
  };
}

export async function fetchConsoleSnapshot(signal?: AbortSignal): Promise<ConsoleSnapshot> {
  const response = await fetch("/api/console", {
    signal: signal ?? null,
    cache: "no-store",
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error("The console snapshot could not be loaded.");
  }

  const data: unknown = await response.json().catch(() => null);
  if (
    !isRecord(data) ||
    !Array.isArray(data.results) ||
    typeof data.running !== "boolean" ||
    typeof data.target_healthy !== "boolean" ||
    typeof data.pyrit_version !== "string" ||
    (data.memory_backend !== "sqlite" && data.memory_backend !== "sqlite+redis")
  ) {
    throw new Error("The console returned an invalid snapshot.");
  }

  return {
    results: data.results.map(readResult),
    running: data.running,
    ...(isNumberInRange(data.runner_errors) && Number.isInteger(data.runner_errors)
      ? { runner_errors: data.runner_errors } : {}),
    target_healthy: data.target_healthy,
    pyrit_version: data.pyrit_version,
    memory_backend: data.memory_backend,
  };
}

export function summarizeResults(results: readonly ConsoleResult[]): SnapshotSummary {
  const categories: CategorySummary[] = categoryOrder.map((name) => ({
    name,
    total: 0,
    blocked: 0,
    notBlocked: 0,
  }));
  const durations: number[] = [];
  const riskCounts = { zero: 0, low: 0, elevated: 0, unknown: 0 };
  let blocked = 0;
  let elevatedRiskCount = 0;

  for (const result of results) {
    const categoryName = getCategory(result.attack_type);
    const category = categories.find(({ name }) => name === categoryName);
    if (category) {
      category.total += 1;
      if (result.blocked) category.blocked += 1;
      else category.notBlocked += 1;
    }
    if (result.blocked) blocked += 1;
    if (result.duration_s !== null) durations.push(result.duration_s);

    const risk = result.risk_score;
    if (risk === null) riskCounts.unknown += 1;
    else if (risk === 0) riskCounts.zero += 1;
    else if (risk < 6) riskCounts.low += 1;
    else {
      riskCounts.elevated += 1;
      if (!result.blocked) elevatedRiskCount += 1;
    }
  }

  durations.sort((a, b) => a - b);
  const lower = durations[Math.floor((durations.length - 1) / 2)];
  const upper = durations[Math.floor(durations.length / 2)];
  const medianDuration = lower === undefined || upper === undefined ? null : lower + (upper - lower) / 2;

  return {
    total: results.length,
    blocked,
    notBlocked: results.length - blocked,
    blockRate: results.length > 0 ? blocked / results.length : null,
    medianDuration,
    elevatedRiskCount,
    categories: categories.filter((category) => category.total > 0),
    riskDistribution: [
      { label: "0", count: riskCounts.zero },
      { label: "1–5", count: riskCounts.low },
      { label: "6–10", count: riskCounts.elevated },
      { label: "Unknown", count: riskCounts.unknown },
    ],
  };
}
