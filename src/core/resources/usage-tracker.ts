import type { UsageCounters } from "@/core/harness/types";
import {
  createInitialUsageCounters as createBaseCounters,
  parseUsageCounters as parseBaseCounters,
} from "@/core/resources/basic-budget";
import type { AIUsageMetadata } from "@/providers/types";

export interface ExtendedUsageCounters extends UsageCounters {
  recoveryOperationsUsed: number;
  replansUsed: number;
  uncertainModelAttempts: number;
  uncertainToolAttempts: number;
  totalArtifactBytes: number;
  tokenMetadataUnavailableCount: number;
}

export function createExtendedUsageCounters(): ExtendedUsageCounters {
  return {
    ...createBaseCounters(),
    recoveryOperationsUsed: 0,
    replansUsed: 0,
    uncertainModelAttempts: 0,
    uncertainToolAttempts: 0,
    totalArtifactBytes: 0,
    tokenMetadataUnavailableCount: 0,
  };
}

export function parseExtendedUsageCounters(
  raw: unknown
): ExtendedUsageCounters {
  const base = parseBaseCounters(raw);
  const rec =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const nn = (key: string) => {
    const val = rec[key];
    return typeof val === "number" && Number.isFinite(val) && val >= 0
      ? val
      : 0;
  };

  return {
    ...base,
    recoveryOperationsUsed: nn("recoveryOperationsUsed"),
    replansUsed: nn("replansUsed"),
    uncertainModelAttempts: nn("uncertainModelAttempts"),
    uncertainToolAttempts: nn("uncertainToolAttempts"),
    totalArtifactBytes: nn("totalArtifactBytes"),
    tokenMetadataUnavailableCount: nn("tokenMetadataUnavailableCount"),
  };
}

/**
 * Ensures usage counters never decrease when reconciling or restoring checkpoints.
 */
export function enforceMonotonicUsage(
  prior: UsageCounters | ExtendedUsageCounters,
  candidate: UsageCounters | ExtendedUsageCounters
): ExtendedUsageCounters {
  const a = parseExtendedUsageCounters(prior);
  const b = parseExtendedUsageCounters(candidate);
  return {
    stepsExecuted: Math.max(a.stepsExecuted, b.stepsExecuted),
    logicalToolCalls: Math.max(a.logicalToolCalls, b.logicalToolCalls),
    toolAttempts: Math.max(a.toolAttempts, b.toolAttempts),
    searchesUsed: Math.max(a.searchesUsed, b.searchesUsed),
    webpageReadsUsed: Math.max(a.webpageReadsUsed, b.webpageReadsUsed),
    modelCalls: Math.max(a.modelCalls, b.modelCalls),
    modelAttempts: Math.max(a.modelAttempts, b.modelAttempts),
    cumulativeToolDurationMs: Math.max(
      a.cumulativeToolDurationMs,
      b.cumulativeToolDurationMs
    ),
    inputTokens: Math.max(a.inputTokens, b.inputTokens),
    outputTokens: Math.max(a.outputTokens, b.outputTokens),
    totalTokens: Math.max(a.totalTokens, b.totalTokens),
    recoveryOperationsUsed: Math.max(
      a.recoveryOperationsUsed,
      b.recoveryOperationsUsed
    ),
    replansUsed: Math.max(a.replansUsed, b.replansUsed),
    uncertainModelAttempts: Math.max(
      a.uncertainModelAttempts,
      b.uncertainModelAttempts
    ),
    uncertainToolAttempts: Math.max(
      a.uncertainToolAttempts,
      b.uncertainToolAttempts
    ),
    totalArtifactBytes: Math.max(a.totalArtifactBytes, b.totalArtifactBytes),
    tokenMetadataUnavailableCount: Math.max(
      a.tokenMetadataUnavailableCount,
      b.tokenMetadataUnavailableCount
    ),
  };
}

export function applyModelResponseUsage(
  current: UsageCounters | ExtendedUsageCounters,
  modelUsage: AIUsageMetadata | null,
  attemptCount: number
): ExtendedUsageCounters {
  const ext = parseExtendedUsageCounters(current);
  const hasTokens =
    modelUsage !== null &&
    (modelUsage.totalTokens !== null || modelUsage.inputTokens !== null);

  return {
    ...ext,
    modelCalls: ext.modelCalls + 1,
    modelAttempts: ext.modelAttempts + Math.max(1, attemptCount),
    inputTokens: ext.inputTokens + (modelUsage?.inputTokens ?? 0),
    outputTokens: ext.outputTokens + (modelUsage?.outputTokens ?? 0),
    totalTokens: ext.totalTokens + (modelUsage?.totalTokens ?? 0),
    tokenMetadataUnavailableCount:
      ext.tokenMetadataUnavailableCount + (hasTokens ? 0 : 1),
  };
}
