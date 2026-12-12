import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { reconcileInterruptedOperations } from "@/core/checkpoints/reconciliation";
import { DatabaseError } from "@/lib/database/errors";
import { classifyExecutionFailure } from "@/core/recovery/classifier";
import { selectRecoveryStrategy } from "@/core/recovery/strategies";
import { createExtendedUsageCounters } from "@/core/resources/usage-tracker";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { OperationJournalRecord } from "@/lib/database/usage";
import type { RunTaskState } from "@/core/harness/types";
import { AIProviderError } from "@/providers/errors";
import { ToolError } from "@/tools/errors";
import type { ArtifactRecord } from "@/types/artifact";
import type { RunStepRecord } from "@/types/run";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const RUN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeBaseTaskState(): RunTaskState {
  return {
    analysis: null,
    plan: null,
    observations: [],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: [],
    lastCompletionRejectionReason: null,
  };
}

function makeOp(overrides: Partial<OperationJournalRecord> = {}): OperationJournalRecord {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    owner_id: OWNER_A,
    run_id: RUN_ID,
    step_sequence: 1,
    operation_key: "tool_step_1",
    operation_type: "tool_execution",
    tool_name: "web_search",
    action_fingerprint: "fp_search",
    idempotency_key: null,
    status: "started",
    reserved_model_attempts: 0,
    reserved_tool_attempts: 1,
    reserved_searches: 1,
    reserved_webpage_reads: 0,
    artifact_id: null,
    evidence_count: 0,
    failure_info: null,
    metadata: {},
    started_at: now,
    completed_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function createJournalTrackingClient(ops: OperationJournalRecord[]) {
  const updates: Array<{ operationId: string; status: string; artifactId?: string | null }> = [];
  const client = {
    async rpc(fnName: string, args: Record<string, unknown>) {
      if (fnName === "reconcile_operation_journal") {
        const target = ops.find((o) => o.id === args.p_operation_id)!;
        target.status = String(args.p_status) as OperationJournalRecord["status"];
        if (args.p_artifact_id != null) target.artifact_id = String(args.p_artifact_id);
        updates.push({
          operationId: target.id,
          status: target.status,
          artifactId: target.artifact_id,
        });
        return { data: { ...target }, error: null };
      }
      throw new Error(`Unexpected RPC ${fnName}`);
    },
  } as unknown as SupabaseClient;

  return { client, updates };
}

describe("Crash Reconciliation & Recovery Engine", () => {
  it("Scenario A: reconciles pending operation interrupted before external dispatch as failed without burning uncertain quota", async () => {
    const op = makeOp({ status: "pending", operation_key: "plan_before_dispatch" });
    const { client, updates } = createJournalTrackingClient([op]);
    const mockStorage = {} as unknown as PrivateArtifactStorageService;

    const result = await reconcileInterruptedOperations({
      client,
      artifactStorage: mockStorage,
      ownerId: OWNER_A,
      runId: RUN_ID,
      openOperations: [op],
      committedSteps: [],
      existingArtifacts: [],
      taskState: makeBaseTaskState(),
      usage: createExtendedUsageCounters(),
    });

    expect(result.requiresApprovalReview).toBe(false);
    expect(result.summaries[0].outcome).toBe("failed");
    expect(updates[0].status).toBe("failed");
    expect(result.updatedUsage.uncertainToolAttempts).toBe(0);
    expect(result.events.some((e) => e.event_type === "operation_reconciled")).toBe(true);
  });

  it("Scenario B: marks interrupted read operation as outcome_unknown and conservatively accounts reserved quota", async () => {
    const op = makeOp({
      status: "started",
      tool_name: "web_search",
      reserved_searches: 1,
      reserved_tool_attempts: 1,
      reserved_model_attempts: 0,
    });
    const { client, updates } = createJournalTrackingClient([op]);
    const mockStorage = {} as unknown as PrivateArtifactStorageService;

    const result = await reconcileInterruptedOperations({
      client,
      artifactStorage: mockStorage,
      ownerId: OWNER_A,
      runId: RUN_ID,
      openOperations: [op],
      committedSteps: [],
      existingArtifacts: [],
      taskState: makeBaseTaskState(),
      usage: createExtendedUsageCounters(),
    });

    expect(result.requiresApprovalReview).toBe(false);
    expect(result.summaries[0].outcome).toBe("outcome_unknown");
    expect(updates[0].status).toBe("outcome_unknown");
    expect(result.updatedUsage.searchesUsed).toBe(1);
    expect(result.updatedUsage.toolAttempts).toBe(1);
    expect(result.updatedUsage.uncertainToolAttempts).toBe(1);
    expect(result.updatedTaskState.observations).toHaveLength(1);
    expect(result.events.some((e) => e.event_type === "operation_outcome_unknown")).toBe(true);
    expect(result.events.some((e) => e.event_type === "resource_usage_uncertain")).toBe(true);
  });

  it("Scenario C: reuses existing ready artifact metadata matching idempotency key without regenerating files", async () => {
    const invocationId = "12345678-1234-4123-8123-123456789012";
    const artifactId = "99999999-9999-4999-8999-999999999999";
    const op = makeOp({
      step_sequence: 3,
      tool_name: "generate_spreadsheet",
      idempotency_key: invocationId,
      metadata: { filename: "scholarships.xlsx", fileFormat: "xlsx" },
    });
    const existingArtifact: ArtifactRecord = {
      id: artifactId,
      owner_id: OWNER_A,
      run_id: RUN_ID,
      file_name: "scholarships.xlsx",
      file_format: "xlsx",
      mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: `${OWNER_A}/${RUN_ID}/${invocationId}-scholarships.xlsx`,
      file_size: 8192,
      status: "ready",
      created_at: new Date().toISOString(),
    };

    const { client, updates } = createJournalTrackingClient([op]);
    const reconcileSpy = vi.fn();
    const mockStorage = {
      reconcileInterruptedArtifact: reconcileSpy,
    } as unknown as PrivateArtifactStorageService;

    const result = await reconcileInterruptedOperations({
      client,
      artifactStorage: mockStorage,
      ownerId: OWNER_A,
      runId: RUN_ID,
      openOperations: [op],
      committedSteps: [],
      existingArtifacts: [existingArtifact],
      taskState: makeBaseTaskState(),
      usage: createExtendedUsageCounters(),
    });

    expect(reconcileSpy).not.toHaveBeenCalled();
    expect(result.reusedArtifacts).toHaveLength(1);
    expect(result.reusedArtifacts[0].id).toBe(artifactId);
    expect(result.updatedTaskState.generatedArtifactIds).toContain(artifactId);
    expect(result.updatedUsage.totalArtifactBytes).toBe(8192);
    expect(updates[0]).toMatchObject({ status: "succeeded", artifactId });
    expect(result.events.some((e) => e.event_type === "existing_artifact_reused")).toBe(true);
  });

  it("Scenario D: repairs missing artifact metadata when deterministic storage object already uploaded", async () => {
    const invocationId = "abcdefab-abcd-4abc-8abc-abcdefabcdef";
    const recoveredArtifactId = "77777777-7777-4777-8777-777777777777";
    const op = makeOp({
      step_sequence: 2,
      tool_name: "generate_report",
      idempotency_key: invocationId,
      metadata: { filename: "summary.md", fileFormat: "md" },
    });
    const recoveredArtifact: ArtifactRecord = {
      id: recoveredArtifactId,
      owner_id: OWNER_A,
      run_id: RUN_ID,
      file_name: "summary.md",
      file_format: "md",
      mime_type: "text/markdown",
      storage_reference: `${OWNER_A}/${RUN_ID}/${invocationId}-summary.md`,
      file_size: 1420,
      status: "ready",
      created_at: new Date().toISOString(),
    };

    const { client, updates } = createJournalTrackingClient([op]);
    const mockStorage = {
      reconcileInterruptedArtifact: vi.fn().mockResolvedValue({
        outcome: "recovered_storage_upload",
        artifact: recoveredArtifact,
      }),
    } as unknown as PrivateArtifactStorageService;

    const result = await reconcileInterruptedOperations({
      client,
      artifactStorage: mockStorage,
      ownerId: OWNER_A,
      runId: RUN_ID,
      openOperations: [op],
      committedSteps: [],
      existingArtifacts: [],
      taskState: makeBaseTaskState(),
      usage: createExtendedUsageCounters(),
    });

    expect(result.reusedArtifacts).toHaveLength(1);
    expect(result.reusedArtifacts[0].id).toBe(recoveredArtifactId);
    expect(result.updatedTaskState.generatedArtifactIds).toContain(recoveredArtifactId);
    expect(updates[0]).toMatchObject({ status: "succeeded", artifactId: recoveredArtifactId });
  });

  it("Scenario E: halts and marks destructive operations for human review without automatic replay", async () => {
    const op = makeOp({
      tool_name: "delete_artifact",
      status: "started",
      metadata: { destructive: true },
    });
    const { client, updates } = createJournalTrackingClient([op]);
    const mockStorage = {} as unknown as PrivateArtifactStorageService;

    const result = await reconcileInterruptedOperations({
      client,
      artifactStorage: mockStorage,
      ownerId: OWNER_A,
      runId: RUN_ID,
      openOperations: [op],
      committedSteps: [],
      existingArtifacts: [],
      taskState: makeBaseTaskState(),
      usage: createExtendedUsageCounters(),
    });

    expect(result.requiresApprovalReview).toBe(true);
    expect(result.summaries[0].requiresUserReview).toBe(true);
    expect(updates[0].status).toBe("outcome_unknown");
  });

  it("reconciles already committed step records without replaying", async () => {
    const op = makeOp({
      step_sequence: 1,
      action_fingerprint: "fp_search",
      status: "started",
    });
    const committed: RunStepRecord[] = [
      {
        id: crypto.randomUUID(),
        run_id: RUN_ID,
        step_sequence: 1,
        action_name: "web_search",
        action_fingerprint: "fp_search",
        status: "completed",
        input_payload: {},
        output_payload: {},
        failure_info: null,
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ];
    const { client, updates } = createJournalTrackingClient([op]);

    const result = await reconcileInterruptedOperations({
      client,
      artifactStorage: {} as PrivateArtifactStorageService,
      ownerId: OWNER_A,
      runId: RUN_ID,
      openOperations: [op],
      committedSteps: committed,
      existingArtifacts: [],
      taskState: makeBaseTaskState(),
      usage: createExtendedUsageCounters(),
    });

    expect(updates[0].status).toBe("succeeded");
    expect(result.updatedUsage.uncertainToolAttempts).toBe(0);
  });

  it("classifies errors accurately and selects safe recovery strategies across quota, transient, and budget cases", () => {
    const providerTransient = classifyExecutionFailure(
      new AIProviderError({
        provider: "gemini",
        code: "PROVIDER_UNAVAILABLE",
        message: "Service overloaded",
        retryable: true,
        httpStatus: 503,
        requestId: "req-1",
      })
    );
    expect(providerTransient.category).toBe("TRANSIENT_PROVIDER_FAILURE");
    expect(providerTransient.retryable).toBe(true);

    const quotaErr = classifyExecutionFailure(
      new ToolError({
        code: "QUOTA_EXCEEDED",
        message: "Monthly search quota reached",
        retryable: false,
        toolId: "web_search",
        invocationId: crypto.randomUUID(),
        httpStatus: 429,
      })
    );
    expect(quotaErr.category).toBe("QUOTA_EXCEEDED");

    const leaseExpired = classifyExecutionFailure(
      new DatabaseError("CONFLICT", "Lease conflict", 409)
    );
    expect(leaseExpired.category).toBe("LEASE_EXPIRED");

    const quotaStrategy = selectRecoveryStrategy({
      category: "QUOTA_EXCEEDED",
      hasRemainingBudget: true,
      hasUsefulCommittedWork: true,
      priorRecoveryAttempts: 0,
      maxRecoveryAttempts: 5,
    });
    expect(quotaStrategy.strategy).toBe("pause_safely");
    expect(quotaStrategy.targetTerminalStatus).toBe("paused");
    expect(quotaStrategy.shouldContinue).toBe(false);

    const exhaustedStrategy = selectRecoveryStrategy({
      category: "TRANSIENT_PROVIDER_FAILURE",
      hasRemainingBudget: false,
      hasUsefulCommittedWork: true,
      priorRecoveryAttempts: 5,
      maxRecoveryAttempts: 5,
    });
    expect(exhaustedStrategy.strategy).toBe("return_partial_result");
    expect(exhaustedStrategy.targetTerminalStatus).toBe("partially_completed");

    const destructiveStrategy = selectRecoveryStrategy({
      category: "PERMISSION_DENIED",
      hasRemainingBudget: true,
      hasUsefulCommittedWork: false,
      priorRecoveryAttempts: 0,
      maxRecoveryAttempts: 5,
      isDestructiveAction: true,
    });
    expect(destructiveStrategy.targetTerminalStatus).toBe("awaiting_approval");
    expect(destructiveStrategy.shouldContinue).toBe(false);
  });
});
