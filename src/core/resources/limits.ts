import { HARD_BUDGET_LIMITS } from "@/core/harness/schemas";
import type { BudgetLimits } from "@/core/harness/types";

export interface ExtendedRunLimits extends BudgetLimits {
  maxPhysicalModelAttempts: number;
  maxPhysicalToolAttempts: number;
  maxRecoveryOperations: number;
  maxReplans: number;
  maxArtifactBytesPerFile: number;
  maxTotalArtifactBytes: number;
  maxTotalTokens: number;
}

export interface SessionQuotaLimits {
  maxActiveRunsPerOwner: number;
  maxRunsPerHour: number;
  maxModelAttemptsPerMinute: number;
  maxSearchRequestsPerMinute: number;
  maxWebpageReadsPerMinute: number;
}

export interface GlobalQuotaLimits {
  maxModelAttemptsPerMinute: number;
  maxSearchRequestsPerMinute: number;
  maxWebpageReadsPerMinute: number;
  enforceWindows: boolean;
}

function parseOptionalPositiveInt(
  raw: string | undefined,
  fallback: number,
  maxCap: number
): number {
  if (!raw) {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return fallback;
  }
  return Math.min(Math.floor(n), maxCap);
}

/**
 * Conservative extended defaults built cleanly atop existing run BudgetLimits
 * so the verified live research flow completes within safe caps.
 */
export const DEFAULT_EXTENDED_RUN_LIMITS: ExtendedRunLimits = {
  ...HARD_BUDGET_LIMITS,
  maxPhysicalModelAttempts: 45,
  maxPhysicalToolAttempts: 35,
  maxRecoveryOperations: 5,
  maxReplans: 3,
  maxArtifactBytesPerFile: 5 * 1024 * 1024,
  maxTotalArtifactBytes: 15 * 1024 * 1024,
  maxTotalTokens: 120_000,
};

export const DEFAULT_SESSION_QUOTA_LIMITS: SessionQuotaLimits = {
  maxActiveRunsPerOwner: 3,
  maxRunsPerHour: 20,
  maxModelAttemptsPerMinute: 120,
  maxSearchRequestsPerMinute: 40,
  maxWebpageReadsPerMinute: 40,
};

export function resolveGlobalQuotaLimits(
  overrides?: Partial<GlobalQuotaLimits>
): GlobalQuotaLimits {
  return {
    maxModelAttemptsPerMinute:
      overrides?.maxModelAttemptsPerMinute ??
      parseOptionalPositiveInt(
        process.env.HARNESS_GLOBAL_MODEL_RPM,
        60,
        500
      ),
    maxSearchRequestsPerMinute:
      overrides?.maxSearchRequestsPerMinute ??
      parseOptionalPositiveInt(
        process.env.HARNESS_GLOBAL_SEARCH_RPM,
        40,
        300
      ),
    maxWebpageReadsPerMinute:
      overrides?.maxWebpageReadsPerMinute ??
      parseOptionalPositiveInt(
        process.env.HARNESS_GLOBAL_WEBPAGE_RPM,
        40,
        300
      ),
    enforceWindows: overrides?.enforceWindows ?? true,
  };
}

export function buildExtendedRunLimits(
  baseLimits: BudgetLimits,
  overrides?: Partial<ExtendedRunLimits>
): ExtendedRunLimits {
  return {
    maxSteps: Math.min(baseLimits.maxSteps, HARD_BUDGET_LIMITS.maxSteps),
    maxSearches: Math.min(baseLimits.maxSearches, HARD_BUDGET_LIMITS.maxSearches),
    maxWebpageReads: Math.min(
      baseLimits.maxWebpageReads,
      HARD_BUDGET_LIMITS.maxWebpageReads
    ),
    maxToolExecutionMs: Math.min(
      baseLimits.maxToolExecutionMs,
      HARD_BUDGET_LIMITS.maxToolExecutionMs
    ),
    maxModelCalls: Math.min(
      baseLimits.maxModelCalls,
      HARD_BUDGET_LIMITS.maxModelCalls
    ),
    maxPhysicalModelAttempts: Math.min(
      overrides?.maxPhysicalModelAttempts ??
        Math.max(
          baseLimits.maxModelCalls + 10,
          Math.ceil(baseLimits.maxModelCalls * 1.5)
        ),
      DEFAULT_EXTENDED_RUN_LIMITS.maxPhysicalModelAttempts
    ),
    maxPhysicalToolAttempts: Math.min(
      overrides?.maxPhysicalToolAttempts ??
        Math.max(baseLimits.maxSteps + 10, Math.ceil(baseLimits.maxSteps * 1.4)),
      DEFAULT_EXTENDED_RUN_LIMITS.maxPhysicalToolAttempts
    ),
    maxRecoveryOperations: Math.min(
      overrides?.maxRecoveryOperations ??
        DEFAULT_EXTENDED_RUN_LIMITS.maxRecoveryOperations,
      DEFAULT_EXTENDED_RUN_LIMITS.maxRecoveryOperations
    ),
    maxReplans: Math.min(
      overrides?.maxReplans ?? DEFAULT_EXTENDED_RUN_LIMITS.maxReplans,
      DEFAULT_EXTENDED_RUN_LIMITS.maxReplans
    ),
    maxArtifactBytesPerFile:
      overrides?.maxArtifactBytesPerFile ??
      DEFAULT_EXTENDED_RUN_LIMITS.maxArtifactBytesPerFile,
    maxTotalArtifactBytes:
      overrides?.maxTotalArtifactBytes ??
      DEFAULT_EXTENDED_RUN_LIMITS.maxTotalArtifactBytes,
    maxTotalTokens: Math.min(
      overrides?.maxTotalTokens ?? DEFAULT_EXTENDED_RUN_LIMITS.maxTotalTokens,
      DEFAULT_EXTENDED_RUN_LIMITS.maxTotalTokens
    ),
  };
}
