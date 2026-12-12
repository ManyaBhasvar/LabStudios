import { describe, expect, it } from "vitest";
import {
  computeBoundedRetryDelayMs,
  isPermanentRunErrorStatus,
  isRunAdvanceableStatus,
  isRunTerminalStatus,
  isRunWaitingStatus,
  mergeIncrementalEvents,
} from "@/lib/runs/client";
import {
  classifyEventCategory,
  dedupeAndSortEvents,
  deriveContextHealthMetrics,
  derivePlanView,
  deriveRecoverySummary,
  deriveSafetySummary,
  sanitizeEventMetadata,
} from "@/lib/runs/event-formatters";
import {
  createRunSubmissionSchema,
  findUnexpectedPrivilegedRunFields,
  submitRunInputSchema,
  type WorkspaceEventDto,
} from "@/lib/runs/schemas";
import { createExtendedUsageCounters } from "@/core/resources/usage-tracker";
import type { CheckpointRecord, RunStepRecord } from "@/types/run";

describe("Checkpoint 12 Run Workspace schemas, formatters, and client controller helpers", () => {
  it("validates run creation and rejects privileged client overrides", () => {
    const valid = createRunSubmissionSchema.safeParse({
      agentId: "11111111-1111-4111-8111-111111111111",
      objective: "Find verified beginner JS courses",
      clientSubmissionId: "22222222-2222-4222-8222-222222222222",
    });
    expect(valid.success).toBe(true);

    const shortObjective = createRunSubmissionSchema.safeParse({
      agentId: "11111111-1111-4111-8111-111111111111",
      objective: " ",
    });
    expect(shortObjective.success).toBe(false);

    const flagged = findUnexpectedPrivilegedRunFields({
      agentId: "11111111-1111-4111-8111-111111111111",
      objective: "Run task",
      ownerId: "forged",
      executionMode: "basic",
      verificationBypass: true,
      resourceConfig: { maxSteps: 999 },
    });
    expect(flagged).toEqual([
      "ownerId",
      "resourceConfig",
      "executionMode",
      "verificationBypass",
    ]);

    expect(
      createRunSubmissionSchema.safeParse({
        agentId: "11111111-1111-4111-8111-111111111111",
        objective: "Test strict mode",
        executionMode: "basic",
      }).success
    ).toBe(false);

    expect(submitRunInputSchema.safeParse({ answer: "  " }).success).toBe(false);
    expect(
      submitRunInputSchema.safeParse({ answer: "Class 12 Science" }).success
    ).toBe(true);
  });

  it("redacts sensitive metadata keys and categorizes telemetry events cleanly", () => {
    const cleaned = sanitizeEventMetadata({
      toolId: "web_search",
      apiKey: "secret-should-strip",
      lease_token: "abc",
      storage_reference: "owners/x/y",
      nested: {
        authorization: "Bearer foo",
        count: 2,
      },
    });
    expect(cleaned).toEqual({
      toolId: "web_search",
      nested: { count: 2 },
    });

    expect(classifyEventCategory("harness_reconfigured")).toBe("harness");
    expect(classifyEventCategory("context_optimized")).toBe("context");
    expect(classifyEventCategory("loop_detected")).toBe("intelligence");
    expect(classifyEventCategory("expired_lease_recovered")).toBe("recovery");
    expect(classifyEventCategory("session_quota_exceeded")).toBe("resource");
    expect(classifyEventCategory("policy_violation_blocked")).toBe("safety");
    expect(classifyEventCategory("approval_requested")).toBe("approval");
  });

  it("deduplicates and orders events monotonically by sequence", () => {
    const e1: WorkspaceEventDto = {
      id: "e1",
      runId: "r1",
      sequence: 1,
      eventType: "run_created",
      category: "lifecycle",
      message: "Created",
      metadata: {},
      createdAt: "2026-12-12T10:00:00Z",
    };
    const e3: WorkspaceEventDto = {
      id: "e3",
      runId: "r1",
      sequence: 3,
      eventType: "plan_created",
      category: "planning",
      message: "Planned",
      metadata: {},
      createdAt: "2026-12-12T10:00:02Z",
    };
    const e2: WorkspaceEventDto = {
      id: "e2",
      runId: "r1",
      sequence: 2,
      eventType: "harness_compiled",
      category: "harness",
      message: "Compiled",
      metadata: {},
      createdAt: "2026-12-12T10:00:01Z",
    };

    const merged = mergeIncrementalEvents([e3, e1], [e2, e3]);
    expect(merged.map((e) => e.sequence)).toEqual([1, 2, 3]);
    expect(dedupeAndSortEvents([e3, e1, e2, e1]).map((e) => e.sequence)).toEqual(
      [1, 2, 3]
    );
  });

  it("computes genuine paired context reduction without fabricating metrics", () => {
    const emptyCtx = deriveContextHealthMetrics([], null);
    expect(emptyCtx.optimizationCount).toBe(0);
    expect(emptyCtx.latestReductionPercentage).toBeNull();
    expect(emptyCtx.latestActualInputTokens).toBeNull();

    const optEvent: WorkspaceEventDto = {
      id: "opt-1",
      runId: "r1",
      sequence: 5,
      eventType: "context_optimized",
      category: "context",
      message: "Compacted",
      metadata: {
        estimatedTokensBefore: 4000,
        estimatedTokensAfter: 3000,
        actualInputTokens: 2810,
        removedDuplicateObservations: 2,
        compactedObservationCount: 3,
        retainedObservationCount: 5,
        selectedEvidenceCount: 4,
      },
      createdAt: "2026-12-12T10:01:00Z",
    };
    const metrics = deriveContextHealthMetrics([optEvent], null);
    expect(metrics.optimizationCount).toBe(1);
    expect(metrics.latestEstimatedBefore).toBe(4000);
    expect(metrics.latestEstimatedAfter).toBe(3000);
    expect(metrics.latestReductionPercentage).toBe(25);
    expect(metrics.latestActualInputTokens).toBe(2810);
    expect(metrics.removedDuplicateObservations).toBe(2);
  });

  it("reports honest recovery, safety, and plan step statuses from committed rows", () => {
    const usage = createExtendedUsageCounters();
    const cps: CheckpointRecord[] = [
      {
        id: "cp1",
        run_id: "r1",
        checkpoint_sequence: 2,
        completed_step_index: 1,
        execution_state: "running",
        harness_config: {},
        task_state: {},
        created_at: "2026-12-12T10:01:00Z",
      },
    ];
    const rec = deriveRecoverySummary([], cps, usage);
    expect(rec.recoveryRequired).toBe(false);
    expect(rec.latestCheckpointSequence).toBe(2);

    const safety = deriveSafetySummary([]);
    expect(safety.allowDestructiveActions).toBe(false);
    expect(safety.policyViolationCount).toBe(0);

    const steps: RunStepRecord[] = [
      {
        id: "s1",
        run_id: "r1",
        step_sequence: 1,
        action_name: "read_knowledge",
        action_fingerprint: "fp1",
        status: "completed",
        input_payload: {},
        output_payload: {},
        failure_info: null,
        started_at: null,
        completed_at: null,
        created_at: "2026-12-12T10:00:10Z",
      },
    ];
    const planView = derivePlanView({
      plan: {
        objective: "Test",
        steps: [
          { id: "p1", title: "Read context", expectedTools: ["read_knowledge"] },
          { id: "p2", title: "Search web", expectedTools: ["web_search"] },
        ],
      },
      steps,
      events: [],
      blockedActions: [
        {
          fingerprint: "fp2",
          actionName: "web_search",
          stateDigest: "sd1",
          failureCount: 2,
          reason: "Loop blocked",
          blockedAt: "2026-12-12T10:00:20Z",
        },
      ],
    });
    expect(planView?.steps[0].status).toBe("completed");
    expect(planView?.steps[1].status).toBe("blocked");
  });

  it("handles run status classification and bounded retry backoff accurately", () => {
    expect(isRunAdvanceableStatus("pending")).toBe(true);
    expect(isRunAdvanceableStatus("running")).toBe(true);
    expect(isRunAdvanceableStatus("paused")).toBe(false);
    expect(isRunWaitingStatus("awaiting_input")).toBe(true);
    expect(isRunWaitingStatus("awaiting_approval")).toBe(true);
    expect(isRunTerminalStatus("completed")).toBe(true);
    expect(isRunTerminalStatus("partially_completed")).toBe(true);
    expect(isRunTerminalStatus("stopped")).toBe(true);
    expect(isRunTerminalStatus("failed")).toBe(true);
    expect(isPermanentRunErrorStatus(400)).toBe(true);
    expect(isPermanentRunErrorStatus(403)).toBe(true);
    expect(isPermanentRunErrorStatus(404)).toBe(true);
    expect(isPermanentRunErrorStatus(409)).toBe(false);
    expect(isPermanentRunErrorStatus(503)).toBe(false);
    expect(computeBoundedRetryDelayMs(1)).toBe(1200);
    expect(computeBoundedRetryDelayMs(2, 3000)).toBe(3000);
    expect(computeBoundedRetryDelayMs(8)).toBeLessThanOrEqual(8000);
  });
});
