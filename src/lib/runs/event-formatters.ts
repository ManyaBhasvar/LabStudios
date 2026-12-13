import type {
  AdaptationHistoryEntry,
  AgentPlan,
  BlockedActionEntry,
  RunTaskState,
} from "@/core/harness/types";
import type { ExtendedUsageCounters } from "@/core/resources/usage-tracker";
import type {
  WorkspaceAdaptationEntry,
  WorkspaceContextHealthMetrics,
  WorkspaceEventDto,
  WorkspaceIntelligenceSummary,
  WorkspacePlanStepView,
  WorkspaceRecoverySummary,
  WorkspaceSafetySummary,
  TimelineEventCategory,
} from "@/lib/runs/schemas";
import type { CheckpointRecord, RunEventRecord, RunStepRecord } from "@/types/run";

const REDACTED_KEY_PATTERN =
  /(?:lease|access|refresh|session|id|csrf|auth|api|secret|bearer)[_-]?token|^(?:token|api[_-]?key|action[_-]?hash|secret|authorization|password|storage[_-]?reference|system[_-]?prompt|raw[_-]?prompt|prompt)$/i;

export function sanitizeEventMetadata(
  raw: Record<string, unknown> | null | undefined,
  depth = 0
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || depth > 3) {
    return {};
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (REDACTED_KEY_PATTERN.test(key)) {
      continue;
    }
    if (typeof value === "string") {
      out[key] = value.length > 500 ? `${value.slice(0, 497)}...` : value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 12).map((item) => {
        if (typeof item === "object" && item !== null && !Array.isArray(item)) {
          return sanitizeEventMetadata(item as Record<string, unknown>, depth + 1);
        }
        return typeof item === "string" && item.length > 200
          ? `${item.slice(0, 197)}...`
          : item;
      });
    } else if (typeof value === "object" && value !== null) {
      out[key] = sanitizeEventMetadata(
        value as Record<string, unknown>,
        depth + 1
      );
    }
  }
  return out;
}

export function classifyEventCategory(eventType: string): TimelineEventCategory {
  if (
    [
      "harness_compiled",
      "harness_reconfigured",
      "toolset_changed",
      "skill_activated",
      "skill_deactivated",
      "adaptation_applied",
      "adaptation_failed",
    ].includes(eventType)
  ) {
    return "harness";
  }
  if (["context_optimized", "context_budget_warning"].includes(eventType)) {
    return "context";
  }
  if (
    [
      "loop_detected",
      "repeated_action_blocked",
      "progress_stalled",
      "replan_requested",
      "plan_revised",
    ].includes(eventType)
  ) {
    return "intelligence";
  }
  if (
    [
      "recovery_started",
      "checkpoint_saved",
      "checkpoint_validated",
      "checkpoint_restored",
      "interrupted_operation_detected",
      "operation_reconciled",
      "operation_outcome_unknown",
      "expired_lease_recovered",
      "existing_artifact_reused",
      "recovery_strategy_selected",
      "recovery_completed",
      "recovery_failed",
      "run_resumed",
    ].includes(eventType)
  ) {
    return "recovery";
  }
  if (
    [
      "resource_reserved",
      "resource_usage_recorded",
      "resource_usage_uncertain",
      "resource_warning",
      "budget_exceeded",
      "session_quota_exceeded",
      "global_capacity_exceeded",
    ].includes(eventType)
  ) {
    return "resource";
  }
  if (
    [
      "verification_started",
      "source_verified",
      "claim_verified",
      "claim_unverified",
      "claim_contradicted",
      "criterion_passed",
      "criterion_failed",
      "artifact_verified",
      "verification_completed",
      "verification_failed",
      "completion_rejected",
    ].includes(eventType)
  ) {
    return "verification";
  }
  if (["policy_violation_blocked", "unsafe_action_blocked"].includes(eventType)) {
    return "safety";
  }
  if (
    [
      "approval_required",
      "approval_requested",
      "approval_granted",
      "approval_rejected",
      "approval_expired",
      "protected_action_started",
      "protected_action_completed",
      "protected_action_failed",
    ].includes(eventType)
  ) {
    return "approval";
  }
  if (["analysis_started", "plan_created"].includes(eventType)) {
    return "planning";
  }
  if (["model_requested", "model_responded"].includes(eventType)) {
    return "model";
  }
  if (
    ["tool_started", "tool_completed", "tool_failed", "evidence_recorded"].includes(
      eventType
    )
  ) {
    return "tool";
  }
  return "lifecycle";
}

export function formatRunEventDto(record: RunEventRecord): WorkspaceEventDto {
  return {
    id: record.id,
    runId: record.run_id,
    sequence: record.event_sequence,
    eventType: record.event_type,
    category: classifyEventCategory(record.event_type),
    message: record.message,
    metadata: sanitizeEventMetadata(record.metadata),
    createdAt: record.created_at,
  };
}

/**
 * Deduplicates by persistent `sequence` (preferring latest entry if duplicate arrives)
 * and sorts monotonically ascending.
 */
export function dedupeAndSortEvents(
  events: readonly WorkspaceEventDto[]
): WorkspaceEventDto[] {
  const bySeq = new Map<number, WorkspaceEventDto>();
  for (const evt of events) {
    bySeq.set(evt.sequence, evt);
  }
  return Array.from(bySeq.values()).sort((a, b) => a.sequence - b.sequence);
}

function asFiniteNumber(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function deriveContextHealthMetrics(
  events: readonly WorkspaceEventDto[],
  taskState: RunTaskState | null
): WorkspaceContextHealthMetrics {
  const optEvents = events.filter((e) => e.eventType === "context_optimized");
  const warningEvents = events.filter(
    (e) => e.eventType === "context_budget_warning"
  );

  const latestOpt =
    optEvents.length > 0 ? optEvents[optEvents.length - 1] : null;
  const meta = latestOpt?.metadata ?? {};

  const before = asFiniteNumber(meta.estimatedTokensBefore);
  const after = asFiniteNumber(meta.estimatedTokensAfter);
  const reduction =
    before !== null && after !== null && before > 0 && after <= before
      ? Number((((before - after) / before) * 100).toFixed(1))
      : null;

  return {
    optimizationCount: optEvents.length,
    latestEstimatedBefore: before,
    latestEstimatedAfter: after,
    latestReductionPercentage: reduction,
    latestActualInputTokens:
      taskState?.lastActualInputTokens ??
      asFiniteNumber(meta.actualInputTokens),
    removedDuplicateObservations:
      asFiniteNumber(meta.removedDuplicateObservations) ?? 0,
    compactedObservationCount:
      asFiniteNumber(meta.compactedObservationCount) ??
      taskState?.contextCompactionCount ??
      0,
    retainedObservationCount:
      asFiniteNumber(meta.retainedObservationCount) ??
      taskState?.observations.length ??
      0,
    selectedEvidenceCount:
      asFiniteNumber(meta.selectedEvidenceCount) ??
      taskState?.knownEvidenceHashes?.length ??
      0,
    budgetWarningsCount: warningEvents.length,
  };
}

export function deriveAdaptationHistory(
  events: readonly WorkspaceEventDto[],
  taskStateHistory: readonly AdaptationHistoryEntry[] | undefined
): WorkspaceAdaptationEntry[] {
  const reconfigEvents = events.filter(
    (e) => e.eventType === "harness_reconfigured"
  );
  if (reconfigEvents.length > 0) {
    return reconfigEvents.map((evt) => {
      const m = evt.metadata;
      const changes =
        typeof m.changes === "object" && m.changes !== null
          ? Object.keys(m.changes as Record<string, unknown>)
          : [];
      return {
        previousVersion: asFiniteNumber(m.previousVersion) ?? 1,
        newVersion: asFiniteNumber(m.newVersion) ?? 1,
        trigger: typeof m.trigger === "string" ? m.trigger : "adaptation",
        reason: evt.message,
        changedFields: changes,
        timestamp: evt.createdAt,
      };
    });
  }

  return (taskStateHistory ?? []).map((entry) => ({
    previousVersion: entry.previousVersion,
    newVersion: entry.newVersion,
    trigger: entry.trigger,
    reason: entry.reason,
    changedFields: [],
    timestamp: entry.timestamp,
  }));
}

export function deriveIntelligenceSummary(
  events: readonly WorkspaceEventDto[],
  taskState: RunTaskState | null
): WorkspaceIntelligenceSummary {
  const blockedList = (
    Array.isArray(taskState?.blockedActions) ? taskState!.blockedActions : []
  ).map((entry: BlockedActionEntry) => ({
    actionName: entry.actionName,
    failureCount: entry.failureCount,
    reason: entry.reason,
    blockedAt: entry.blockedAt,
  }));

  const loopCount = events.filter((e) => e.eventType === "loop_detected").length;
  const intelligenceEvents = events
    .filter((e) => e.category === "intelligence")
    .map((e) => ({
      eventType: e.eventType,
      message: e.message,
      createdAt: e.createdAt,
    }));

  return {
    blockedActionsCount: blockedList.length,
    blockedActions: blockedList,
    loopDetectionCount: loopCount,
    replanCount:
      taskState?.replanCount ??
      events.filter((e) => e.eventType === "plan_revised").length,
    pendingReplan: taskState?.pendingReplan
      ? {
          trigger: taskState.pendingReplan.trigger,
          reason: taskState.pendingReplan.reason,
          requestedAt: taskState.pendingReplan.requestedAt,
        }
      : null,
    intelligenceMessages: intelligenceEvents,
  };
}

export function deriveRecoverySummary(
  events: readonly WorkspaceEventDto[],
  checkpoints: readonly CheckpointRecord[],
  usage: ExtendedUsageCounters
): WorkspaceRecoverySummary {
  const latestCp =
    checkpoints.length > 0 ? checkpoints[checkpoints.length - 1] : null;
  const interrupted = events.filter(
    (e) => e.eventType === "interrupted_operation_detected"
  ).length;
  const expiredLeases = events.filter(
    (e) => e.eventType === "expired_lease_recovered"
  ).length;
  const unknownCount = events.filter(
    (e) => e.eventType === "operation_outcome_unknown"
  ).length;
  const reusedArtifacts = events
    .filter((e) => e.eventType === "existing_artifact_reused")
    .map((e) => ({
      artifactId: String(e.metadata.artifactId ?? ""),
      filename: String(e.metadata.filename ?? "artifact"),
    }))
    .filter((a) => a.artifactId.length > 0);

  const recoveryEvents = events.filter((e) =>
    [
      "recovery_started",
      "checkpoint_restored",
      "operation_reconciled",
      "operation_outcome_unknown",
      "expired_lease_recovered",
      "existing_artifact_reused",
      "recovery_completed",
      "recovery_failed",
      "run_resumed",
    ].includes(e.eventType)
  );

  const lastRecoveryMsg =
    recoveryEvents.length > 0
      ? recoveryEvents[recoveryEvents.length - 1].message
      : null;

  return {
    latestCheckpointSequence: latestCp?.checkpoint_sequence ?? 0,
    latestCheckpointAt: latestCp?.created_at ?? null,
    completedStepIndex: latestCp?.completed_step_index ?? 0,
    recoveryOperationsUsed: usage.recoveryOperationsUsed,
    interruptedOperationsDetected: interrupted,
    expiredLeasesRecovered: expiredLeases,
    reusedArtifacts,
    outcomeUnknownCount: unknownCount,
    recoveryRequired:
      usage.recoveryOperationsUsed > 0 ||
      interrupted > 0 ||
      expiredLeases > 0 ||
      reusedArtifacts.length > 0,
    lastRecoveryMessage: lastRecoveryMsg,
  };
}

export function deriveSafetySummary(
  events: readonly WorkspaceEventDto[]
): WorkspaceSafetySummary {
  const safetyEvents = events.filter((e) => e.category === "safety");
  const policyViolationCount = safetyEvents.filter(
    (e) => e.eventType === "policy_violation_blocked"
  ).length;
  const unsafeActionsBlockedCount = safetyEvents.filter(
    (e) => e.eventType === "unsafe_action_blocked"
  ).length;

  return {
    allowDestructiveActions: false,
    policyViolationCount,
    unsafeActionsBlockedCount,
    incidents: safetyEvents.map((e) => ({
      eventType: e.eventType,
      message: e.message,
      createdAt: e.createdAt,
    })),
  };
}

export function derivePlanView(params: {
  plan: AgentPlan | null;
  steps: readonly RunStepRecord[];
  events: readonly WorkspaceEventDto[];
  blockedActions: readonly BlockedActionEntry[] | undefined;
}): {
  objective: string;
  steps: WorkspacePlanStepView[];
  revised: boolean;
  revisionReason: string | null;
} | null {
  if (!params.plan) {
    return null;
  }

  const reviseEvents = params.events.filter(
    (e) => e.eventType === "plan_revised"
  );
  const blockedNames = new Set(
    (params.blockedActions ?? []).map((b) => b.actionName)
  );
  const completedStepsByTool = new Map<string, RunStepRecord[]>();
  for (const s of params.steps) {
    const arr = completedStepsByTool.get(s.action_name) ?? [];
    arr.push(s);
    completedStepsByTool.set(s.action_name, arr);
  }

  // Track consumed step indices per tool so repeated tools match sequentially
  const consumed = new Map<string, number>();

  const stepViews: WorkspacePlanStepView[] = params.plan.steps.map((step) => {
    let matched: RunStepRecord | null = null;
    for (const tool of step.expectedTools) {
      const pool = completedStepsByTool.get(tool);
      const cursor = consumed.get(tool) ?? 0;
      if (pool && cursor < pool.length) {
        matched = pool[cursor];
        consumed.set(tool, cursor + 1);
        break;
      }
    }

    let status: WorkspacePlanStepView["status"] = "pending";
    if (matched) {
      if (matched.status === "completed") {
        status = "completed";
      } else if (matched.status === "failed") {
        status = blockedNames.has(matched.action_name) ? "blocked" : "failed";
      }
    } else if (step.expectedTools.some((t) => blockedNames.has(t))) {
      status = "blocked";
    }

    return {
      id: step.id,
      title: step.title,
      expectedTools: [...step.expectedTools],
      status,
      stepSequence: matched?.step_sequence ?? null,
    };
  });

  return {
    objective: params.plan.objective,
    steps: stepViews,
    revised: reviseEvents.length > 0,
    revisionReason:
      reviseEvents.length > 0
        ? reviseEvents[reviseEvents.length - 1].message
        : null,
  };
}
