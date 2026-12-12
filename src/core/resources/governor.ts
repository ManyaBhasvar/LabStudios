import type { SupabaseClient } from "@supabase/supabase-js";
import type { BudgetLimits, UsageCounters } from "@/core/harness/types";
import {
  DEFAULT_SESSION_QUOTA_LIMITS,
  type ExtendedRunLimits,
  type GlobalQuotaLimits,
  type SessionQuotaLimits,
  buildExtendedRunLimits,
  resolveGlobalQuotaLimits,
} from "@/core/resources/limits";
import {
  type ResourceReservationOutcome,
  type ResourceReservationRequest,
  reconcileReservedOperation,
  reserveOperationCapacity,
} from "@/core/resources/reservations";
import { checkSessionRunCreationQuota } from "@/core/resources/session-quota";
import {
  type ExtendedUsageCounters,
  parseExtendedUsageCounters,
} from "@/core/resources/usage-tracker";

export interface ResourceCheckVerdict {
  allowed: boolean;
  scope?: "run" | "session" | "global";
  exceededMetric?: string;
  reason?: string;
  warnings: Array<{ metric: string; current: number; limit: number; reason: string }>;
}

export interface ResourceGovernorConfig {
  sessionLimits?: Partial<SessionQuotaLimits>;
  globalLimits?: Partial<GlobalQuotaLimits>;
  runLimitOverrides?: Partial<ExtendedRunLimits>;
}

export class ResourceGovernor {
  private readonly sessionLimits: SessionQuotaLimits;
  private readonly globalLimits: GlobalQuotaLimits;
  private readonly runLimitOverrides?: Partial<ExtendedRunLimits>;

  constructor(config: ResourceGovernorConfig = {}) {
    this.sessionLimits = {
      ...DEFAULT_SESSION_QUOTA_LIMITS,
      ...config.sessionLimits,
    };
    this.globalLimits = resolveGlobalQuotaLimits(config.globalLimits);
    this.runLimitOverrides = config.runLimitOverrides;
  }

  getExtendedRunLimits(base: BudgetLimits): ExtendedRunLimits {
    return buildExtendedRunLimits(base, this.runLimitOverrides);
  }

  evaluateRunLimits(params: {
    baseLimits: BudgetLimits;
    usage: UsageCounters | ExtendedUsageCounters;
    toolId?: string;
    plannedModelAttempts?: number;
    plannedToolAttempts?: number;
    isReplan?: boolean;
    isRecovery?: boolean;
  }): ResourceCheckVerdict {
    const limits = this.getExtendedRunLimits(params.baseLimits);
    const usage = parseExtendedUsageCounters(params.usage);
    const warnings: ResourceCheckVerdict["warnings"] = [];

    const checkCap = (
      metric: string,
      current: number,
      maxAllowed: number,
      delta: number,
      label: string
    ): ResourceCheckVerdict | null => {
      if (current >= maxAllowed || current + delta > maxAllowed) {
        return {
          allowed: false,
          scope: "run",
          exceededMetric: metric,
          reason: `${label} limit reached (${current}/${maxAllowed}).`,
          warnings,
        };
      }
      if (maxAllowed > 0 && current / maxAllowed >= 0.85) {
        warnings.push({
          metric,
          current,
          limit: maxAllowed,
          reason: `${label} approaching limit (${current}/${maxAllowed}).`,
        });
      }
      return null;
    };

    const checks = [
      checkCap("maxSteps", usage.stepsExecuted, limits.maxSteps, 0, "Execution step"),
      checkCap("maxModelCalls", usage.modelCalls, limits.maxModelCalls, 0, "Logical model call"),
      checkCap(
        "maxPhysicalModelAttempts",
        usage.modelAttempts,
        limits.maxPhysicalModelAttempts,
        params.plannedModelAttempts ?? 0,
        "Physical model attempt"
      ),
      checkCap(
        "maxPhysicalToolAttempts",
        usage.toolAttempts,
        limits.maxPhysicalToolAttempts,
        params.plannedToolAttempts ?? 0,
        "Physical tool attempt"
      ),
      checkCap(
        "maxToolExecutionMs",
        usage.cumulativeToolDurationMs,
        limits.maxToolExecutionMs,
        0,
        "Cumulative tool execution time"
      ),
      checkCap(
        "maxTotalTokens",
        usage.totalTokens,
        limits.maxTotalTokens,
        0,
        "Total token"
      ),
      checkCap(
        "maxTotalArtifactBytes",
        usage.totalArtifactBytes,
        limits.maxTotalArtifactBytes,
        0,
        "Artifact storage byte"
      ),
    ];

    for (const failed of checks) {
      if (failed) {
        return failed;
      }
    }

    if (params.toolId === "web_search") {
      const searchFail = checkCap(
        "maxSearches",
        usage.searchesUsed,
        limits.maxSearches,
        1,
        "Logical web search"
      );
      if (searchFail) return searchFail;
    }

    if (params.toolId === "read_webpage") {
      const pageFail = checkCap(
        "maxWebpageReads",
        usage.webpageReadsUsed,
        limits.maxWebpageReads,
        1,
        "Logical webpage read"
      );
      if (pageFail) return pageFail;
    }

    if (params.isReplan) {
      const replanFail = checkCap(
        "maxReplans",
        usage.replansUsed,
        limits.maxReplans,
        1,
        "Replan operation"
      );
      if (replanFail) return replanFail;
    }

    if (params.isRecovery) {
      const recFail = checkCap(
        "maxRecoveryOperations",
        usage.recoveryOperationsUsed,
        limits.maxRecoveryOperations,
        1,
        "Recovery operation"
      );
      if (recFail) return recFail;
    }

    return { allowed: true, warnings };
  }

  async checkRunStartAllowed(params: {
    client: SupabaseClient;
    ownerId: string;
  }): Promise<ResourceCheckVerdict> {
    if (!this.globalLimits.enforceWindows) {
      return { allowed: true, warnings: [] };
    }
    const sessionCheck = await checkSessionRunCreationQuota({
      client: params.client,
      ownerId: params.ownerId,
      limits: this.sessionLimits,
    });
    if (!sessionCheck.allowed) {
      return {
        allowed: false,
        scope: "session",
        exceededMetric: sessionCheck.metric,
        reason: sessionCheck.reason,
        warnings: [],
      };
    }
    return { allowed: true, warnings: [] };
  }

  async reserveOperation(params: {
    client: SupabaseClient;
    request: ResourceReservationRequest;
  }): Promise<ResourceReservationOutcome> {
    return reserveOperationCapacity({
      client: params.client,
      request: params.request,
      sessionLimits: this.sessionLimits,
      globalLimits: this.globalLimits,
    });
  }

  async reconcileOperation(params: {
    client: SupabaseClient;
    operationId: string;
    ownerId: string;
    status: "succeeded" | "failed" | "outcome_unknown";
    artifactId?: string | null;
    evidenceCount?: number;
    failureInfo?: Record<string, unknown> | null;
    metadata?: Record<string, unknown>;
    tokensDelta?: number;
  }) {
    return reconcileReservedOperation(params);
  }
}
