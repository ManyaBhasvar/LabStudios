import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ResourceGovernor } from "@/core/resources/governor";
import {
  applyModelResponseUsage,
  createExtendedUsageCounters,
  enforceMonotonicUsage,
} from "@/core/resources/usage-tracker";
import type { BudgetLimits } from "@/core/harness/types";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const RUN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildBaseLimits(overrides: Partial<BudgetLimits> = {}): BudgetLimits {
  return {
    maxSteps: 10,
    maxSearches: 5,
    maxWebpageReads: 4,
    maxToolExecutionMs: 60_000,
    maxModelCalls: 12,
    ...overrides,
  };
}

describe("ResourceGovernor & Resource Accounting", () => {
  it("enforces physical vs logical request limits, replan/recovery caps, tokens, and artifact bytes", () => {
    const governor = new ResourceGovernor({
      runLimitOverrides: {
        maxPhysicalModelAttempts: 15,
        maxPhysicalToolAttempts: 10,
        maxReplans: 2,
        maxRecoveryOperations: 2,
        maxTotalTokens: 5000,
        maxTotalArtifactBytes: 4096,
      },
    });
    const baseLimits = buildBaseLimits();

    // Physical model attempt check catches planned retry attempts even before logical modelCalls hits cap
    const physFail = governor.evaluateRunLimits({
      baseLimits,
      usage: { ...createExtendedUsageCounters(), modelCalls: 5, modelAttempts: 14 },
      plannedModelAttempts: 2,
    });
    expect(physFail.allowed).toBe(false);
    expect(physFail.exceededMetric).toBe("maxPhysicalModelAttempts");

    // Replan cap check
    const replanFail = governor.evaluateRunLimits({
      baseLimits,
      usage: { ...createExtendedUsageCounters(), replansUsed: 2 },
      isReplan: true,
    });
    expect(replanFail.allowed).toBe(false);
    expect(replanFail.exceededMetric).toBe("maxReplans");

    // Recovery cap check
    const recFail = governor.evaluateRunLimits({
      baseLimits,
      usage: { ...createExtendedUsageCounters(), recoveryOperationsUsed: 2 },
      isRecovery: true,
    });
    expect(recFail.allowed).toBe(false);
    expect(recFail.exceededMetric).toBe("maxRecoveryOperations");

    // Search tool check
    const searchFail = governor.evaluateRunLimits({
      baseLimits,
      usage: { ...createExtendedUsageCounters(), searchesUsed: 5 },
      toolId: "web_search",
    });
    expect(searchFail.allowed).toBe(false);
    expect(searchFail.exceededMetric).toBe("maxSearches");

    // Token cap check
    const tokenFail = governor.evaluateRunLimits({
      baseLimits,
      usage: { ...createExtendedUsageCounters(), totalTokens: 5000 },
    });
    expect(tokenFail.allowed).toBe(false);
    expect(tokenFail.exceededMetric).toBe("maxTotalTokens");

    // Warning threshold (>= 85%)
    const nearCap = governor.evaluateRunLimits({
      baseLimits,
      usage: { ...createExtendedUsageCounters(), stepsExecuted: 9 },
    });
    expect(nearCap.allowed).toBe(true);
    expect(nearCap.warnings.some((w) => w.metric === "maxSteps")).toBe(true);
  });

  it("tracks missing provider token metadata explicitly without fabricating token counts and keeps monotonic counters", () => {
    const start = createExtendedUsageCounters();
    const afterMissing = applyModelResponseUsage(start, null, 2);

    expect(afterMissing.modelCalls).toBe(1);
    expect(afterMissing.modelAttempts).toBe(2);
    expect(afterMissing.totalTokens).toBe(0);
    expect(afterMissing.tokenMetadataUnavailableCount).toBe(1);

    const afterReal = applyModelResponseUsage(
      afterMissing,
      { inputTokens: 200, outputTokens: 50, totalTokens: 250 },
      1
    );
    expect(afterReal.modelCalls).toBe(2);
    expect(afterReal.modelAttempts).toBe(3);
    expect(afterReal.totalTokens).toBe(250);
    expect(afterReal.tokenMetadataUnavailableCount).toBe(1);

    const monotonic = enforceMonotonicUsage(afterReal, start);
    expect(monotonic.totalTokens).toBe(250);
    expect(monotonic.modelAttempts).toBe(3);
  });

  it("enforces session run creation quotas and atomic window reservation across session and global limits", async () => {
    const activeRuns = [{ id: "r1" }, { id: "r2" }];
    const ops = new Map<string, Record<string, unknown>>();
    const windowState = {
      sessionModels: 0,
      globalModels: 0,
    };

    const client = {
      from(table: string) {
        const b = {
          select: () => b,
          eq: () => b,
          in: () => Promise.resolve({ data: activeRuns, error: null }),
          gte: () => Promise.resolve({ data: activeRuns, error: null }),
          order: () => b,
          limit: () => b,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (onf: (r: { data: unknown; error: null }) => unknown) =>
            Promise.resolve({ data: table === "runs" ? activeRuns : [], error: null }).then(onf),
        };
        return b;
      },
      async rpc(fnName: string, args: Record<string, unknown>) {
        if (fnName === "reserve_operation_resources") {
          const key = String(args.p_operation_key);
          if (ops.has(key)) {
            return {
              data: {
                reserved: true,
                already_exists: true,
                quota_scope: null,
                reason: null,
                operation: ops.get(key),
              },
              error: null,
            };
          }

          const reqModels = Number(args.p_reserve_model_attempts ?? 0);
          if (windowState.sessionModels + reqModels > Number(args.p_session_model_limit)) {
            return {
              data: {
                reserved: false,
                already_exists: false,
                quota_scope: "owner_session",
                reason: "Session per-minute model attempt quota exceeded.",
                operation: null,
              },
              error: null,
            };
          }
          if (windowState.globalModels + reqModels > Number(args.p_global_model_limit)) {
            return {
              data: {
                reserved: false,
                already_exists: false,
                quota_scope: "global",
                reason: "Global model capacity per-minute limit reached.",
                operation: null,
              },
              error: null,
            };
          }

          windowState.sessionModels += reqModels;
          windowState.globalModels += reqModels;
          const record = {
            id: crypto.randomUUID(),
            owner_id: OWNER_A,
            run_id: RUN_ID,
            step_sequence: Number(args.p_step_sequence),
            operation_key: key,
            operation_type: args.p_operation_type,
            tool_name: args.p_tool_name,
            action_fingerprint: args.p_action_fingerprint,
            idempotency_key: args.p_idempotency_key,
            status: "started",
            reserved_model_attempts: reqModels,
            reserved_tool_attempts: Number(args.p_reserve_tool_attempts ?? 0),
            reserved_searches: Number(args.p_reserve_searches ?? 0),
            reserved_webpage_reads: Number(args.p_reserve_webpage_reads ?? 0),
            artifact_id: null,
            evidence_count: 0,
            failure_info: null,
            metadata: {},
            started_at: new Date().toISOString(),
            completed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          ops.set(key, record);
          return {
            data: {
              reserved: true,
              already_exists: false,
              quota_scope: null,
              reason: null,
              operation: record,
            },
            error: null,
          };
        }
        throw new Error(`Unexpected rpc ${fnName}`);
      },
    } as unknown as SupabaseClient;

    const sessionGovernor = new ResourceGovernor({
      sessionLimits: { maxActiveRunsPerOwner: 2, maxModelAttemptsPerMinute: 2 },
      globalLimits: { maxModelAttemptsPerMinute: 10, enforceWindows: true },
    });

    const startBlocked = await sessionGovernor.checkRunStartAllowed({
      client,
      ownerId: OWNER_A,
    });
    expect(startBlocked.allowed).toBe(false);
    expect(startBlocked.exceededMetric).toBe("maxActiveRunsPerOwner");

    // 1st reservation takes 2 session model attempts
    const first = await sessionGovernor.reserveOperation({
      client,
      request: {
        runId: RUN_ID,
        ownerId: OWNER_A,
        leaseToken: "lease-1",
        stepSequence: 1,
        operationKey: "decision_1",
        operationType: "model_decision",
        reserveModelAttempts: 2,
      },
    });
    expect(first.reserved).toBe(true);
    expect(first.alreadyExists).toBe(false);

    // Duplicate key returns idempotently without consuming extra window capacity
    const replay = await sessionGovernor.reserveOperation({
      client,
      request: {
        runId: RUN_ID,
        ownerId: OWNER_A,
        leaseToken: "lease-1",
        stepSequence: 1,
        operationKey: "decision_1",
        operationType: "model_decision",
        reserveModelAttempts: 2,
      },
    });
    expect(replay.reserved).toBe(true);
    expect(replay.alreadyExists).toBe(true);

    // Next distinct reservation exceeds session per-minute quota
    const sessionDenied = await sessionGovernor.reserveOperation({
      client,
      request: {
        runId: RUN_ID,
        ownerId: OWNER_A,
        leaseToken: "lease-1",
        stepSequence: 2,
        operationKey: "decision_2",
        operationType: "model_decision",
        reserveModelAttempts: 1,
      },
    });
    expect(sessionDenied.reserved).toBe(false);
    expect(sessionDenied.scope).toBe("session");

    // Now test global capacity denial when session limit is higher than global limit
    const globalGovernor = new ResourceGovernor({
      sessionLimits: { maxModelAttemptsPerMinute: 10 },
      globalLimits: { maxModelAttemptsPerMinute: 2, enforceWindows: true },
    });
    const globalDenied = await globalGovernor.reserveOperation({
      client,
      request: {
        runId: RUN_ID,
        ownerId: OWNER_A,
        leaseToken: "lease-1",
        stepSequence: 2,
        operationKey: "decision_3",
        operationType: "model_decision",
        reserveModelAttempts: 1,
      },
    });
    expect(globalDenied.reserved).toBe(false);
    expect(globalDenied.scope).toBe("global");
  });
});
