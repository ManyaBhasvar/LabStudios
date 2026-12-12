import { HARD_BUDGET_LIMITS } from "@/core/harness/schemas";
import type { BudgetLimits, UsageCounters } from "@/core/harness/types";

export function createInitialUsageCounters(): UsageCounters {
  return {
    stepsExecuted: 0,
    logicalToolCalls: 0,
    toolAttempts: 0,
    searchesUsed: 0,
    webpageReadsUsed: 0,
    modelCalls: 0,
    modelAttempts: 0,
    cumulativeToolDurationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
}

export function parseUsageCounters(raw: unknown): UsageCounters {
  const base = createInitialUsageCounters();
  if (typeof raw !== "object" || raw === null) {
    return base;
  }
  const rec = raw as Record<string, unknown>;
  const num = (key: keyof UsageCounters): number =>
    typeof rec[key] === "number" && Number.isFinite(rec[key]) && rec[key] >= 0
      ? (rec[key] as number)
      : (base[key] ?? 0);

  return {
    stepsExecuted: num("stepsExecuted"),
    logicalToolCalls: num("logicalToolCalls"),
    toolAttempts: num("toolAttempts"),
    searchesUsed: num("searchesUsed"),
    webpageReadsUsed: num("webpageReadsUsed"),
    modelCalls: num("modelCalls"),
    modelAttempts: num("modelAttempts"),
    cumulativeToolDurationMs: num("cumulativeToolDurationMs"),
    inputTokens: num("inputTokens"),
    outputTokens: num("outputTokens"),
    totalTokens: num("totalTokens"),
  };
}

export function clampBudgetLimits(raw: Partial<BudgetLimits> | undefined): BudgetLimits {
  const clamp = (val: unknown, hardMax: number, minVal: number): number => {
    if (typeof val !== "number" || !Number.isFinite(val)) {
      return hardMax;
    }
    return Math.min(Math.max(Math.floor(val), minVal), hardMax);
  };

  return {
    maxSteps: clamp(raw?.maxSteps, HARD_BUDGET_LIMITS.maxSteps, 1),
    maxSearches: clamp(raw?.maxSearches, HARD_BUDGET_LIMITS.maxSearches, 0),
    maxWebpageReads: clamp(raw?.maxWebpageReads, HARD_BUDGET_LIMITS.maxWebpageReads, 0),
    maxToolExecutionMs: clamp(
      raw?.maxToolExecutionMs,
      HARD_BUDGET_LIMITS.maxToolExecutionMs,
      1000
    ),
    maxModelCalls: clamp(raw?.maxModelCalls, HARD_BUDGET_LIMITS.maxModelCalls, 1),
  };
}

export interface BudgetCheckResult {
  allowed: boolean;
  exceededMetric?:
    | "maxSteps"
    | "maxSearches"
    | "maxWebpageReads"
    | "maxToolExecutionMs"
    | "maxModelCalls";
  reason?: string;
}

export function checkBudgetForNextStep(
  limits: BudgetLimits,
  usage: UsageCounters
): BudgetCheckResult {
  if (usage.stepsExecuted >= limits.maxSteps) {
    return {
      allowed: false,
      exceededMetric: "maxSteps",
      reason: `Execution step limit reached (${usage.stepsExecuted}/${limits.maxSteps}).`,
    };
  }
  if (usage.modelCalls >= limits.maxModelCalls) {
    return {
      allowed: false,
      exceededMetric: "maxModelCalls",
      reason: `Model call budget reached (${usage.modelCalls}/${limits.maxModelCalls}).`,
    };
  }
  if (usage.cumulativeToolDurationMs >= limits.maxToolExecutionMs) {
    return {
      allowed: false,
      exceededMetric: "maxToolExecutionMs",
      reason: `Cumulative tool execution budget reached (${usage.cumulativeToolDurationMs}ms/${limits.maxToolExecutionMs}ms).`,
    };
  }
  return { allowed: true };
}

export function checkBudgetForTool(
  limits: BudgetLimits,
  usage: UsageCounters,
  toolId: string
): BudgetCheckResult {
  const baseCheck = checkBudgetForNextStep(limits, usage);
  if (!baseCheck.allowed) {
    return baseCheck;
  }

  if (toolId === "web_search" && usage.searchesUsed >= limits.maxSearches) {
    return {
      allowed: false,
      exceededMetric: "maxSearches",
      reason: `Logical web search limit reached (${usage.searchesUsed}/${limits.maxSearches}).`,
    };
  }

  if (
    toolId === "read_webpage" &&
    usage.webpageReadsUsed >= limits.maxWebpageReads
  ) {
    return {
      allowed: false,
      exceededMetric: "maxWebpageReads",
      reason: `Logical webpage read limit reached (${usage.webpageReadsUsed}/${limits.maxWebpageReads}).`,
    };
  }

  return { allowed: true };
}
