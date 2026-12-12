import { buildRunEvent, type PendingRunEvent } from "@/core/telemetry/events";

export function buildRecoveryStartedEvent(params: {
  reason: string;
  openOperationCount: number;
  recoveredExpiredLease: boolean;
}): PendingRunEvent {
  return buildRunEvent("recovery_started", params.reason, {
    openOperationCount: params.openOperationCount,
    recoveredExpiredLease: params.recoveredExpiredLease,
  });
}

export function buildCheckpointValidatedEvent(params: {
  checkpointSequence: number;
  valid: boolean;
  reason?: string;
}): PendingRunEvent {
  return buildRunEvent(
    "checkpoint_validated",
    params.reason ??
      `Validated checkpoint sequence ${params.checkpointSequence} (${params.valid ? "valid" : "invalid"}).`,
    {
      checkpointSequence: params.checkpointSequence,
      valid: params.valid,
    }
  );
}

export function buildCheckpointRestoredEvent(params: {
  checkpointSequence: number;
  completedStepIndex: number;
}): PendingRunEvent {
  return buildRunEvent(
    "checkpoint_restored",
    `Restored committed execution state from checkpoint #${params.checkpointSequence} (step ${params.completedStepIndex}).`,
    {
      checkpointSequence: params.checkpointSequence,
      completedStepIndex: params.completedStepIndex,
    }
  );
}

export function buildInterruptedOperationEvent(params: {
  operationKey: string;
  operationType: string;
  toolName?: string | null;
}): PendingRunEvent {
  return buildRunEvent(
    "interrupted_operation_detected",
    `Detected interrupted operation "${params.operationKey}" (${params.operationType}).`,
    {
      operationKey: params.operationKey,
      operationType: params.operationType,
      toolName: params.toolName ?? null,
    }
  );
}

export function buildOperationReconciledEvent(params: {
  operationKey: string;
  outcome: "succeeded" | "failed" | "outcome_unknown";
  strategy: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent(
    params.outcome === "outcome_unknown"
      ? "operation_outcome_unknown"
      : "operation_reconciled",
    params.reason,
    {
      operationKey: params.operationKey,
      outcome: params.outcome,
      strategy: params.strategy,
    }
  );
}

export function buildExpiredLeaseRecoveredEvent(): PendingRunEvent {
  return buildRunEvent(
    "expired_lease_recovered",
    "Recovered run execution after prior lease expiration; verifying state before continuing.",
    {}
  );
}

export function buildExistingArtifactReusedEvent(params: {
  artifactId: string;
  filename: string;
  invocationId: string;
}): PendingRunEvent {
  return buildRunEvent(
    "existing_artifact_reused",
    `Reused existing verified artifact "${params.filename}" without duplicate generation.`,
    {
      artifactId: params.artifactId,
      filename: params.filename,
      invocationId: params.invocationId,
    }
  );
}

export function buildRecoveryStrategySelectedEvent(params: {
  category: string;
  strategy: string;
  operation: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("recovery_strategy_selected", params.reason, {
    category: params.category,
    strategy: params.strategy,
    operation: params.operation,
  });
}

export function buildRecoveryCompletedEvent(params: {
  succeeded: boolean;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent(
    params.succeeded ? "recovery_completed" : "recovery_failed",
    params.reason,
    { succeeded: params.succeeded }
  );
}

export function buildRunResumedEvent(params: {
  fromStatus: string;
  checkpointSequence: number;
}): PendingRunEvent {
  return buildRunEvent(
    "run_resumed",
    `Resumed execution cleanly from status "${params.fromStatus}" at checkpoint #${params.checkpointSequence}.`,
    {
      fromStatus: params.fromStatus,
      checkpointSequence: params.checkpointSequence,
    }
  );
}
