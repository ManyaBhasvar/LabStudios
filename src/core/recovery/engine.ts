import type { SupabaseClient } from "@supabase/supabase-js";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import { CheckpointManager } from "@/core/checkpoints/manager";
import {
  type CrashReconciliationResult,
  reconcileInterruptedOperations,
} from "@/core/checkpoints/reconciliation";
import { classifyExecutionFailure } from "@/core/recovery/classifier";
import { listUnfinishedOperationsForRun } from "@/core/recovery/operation-journal";
import {
  type RecoveryDecision,
  selectRecoveryStrategy,
} from "@/core/recovery/strategies";
import type {
  AgentDefinition,
  BudgetLimits,
  RunTaskState,
  UsageCounters,
} from "@/core/harness/types";
import type { PendingRunEvent } from "@/core/telemetry/events";
import {
  buildCheckpointRestoredEvent,
  buildCheckpointValidatedEvent,
  buildExpiredLeaseRecoveredEvent,
  buildRecoveryCompletedEvent,
  buildRecoveryStartedEvent,
  buildRecoveryStrategySelectedEvent,
} from "@/core/telemetry/recovery-events";
import type { RunRecord } from "@/types/run";

export interface ResumeReconciliationReport {
  safeToContinue: boolean;
  reconciled: boolean;
  checkpointSequence: number;
  taskState: RunTaskState;
  usage: UsageCounters;
  events: PendingRunEvent[];
  failureReason?: string;
  targetTerminalStatus?: "failed" | "partially_completed" | "awaiting_approval" | "paused";
}

export class AdaptiveRecoveryEngine {
  private readonly checkpointManager = new CheckpointManager();

  async prepareAndReconcile(params: {
    client: SupabaseClient;
    artifactStorage: PrivateArtifactStorageService;
    run: RunRecord;
    ownerId: string;
    recoveredExpiredLease: boolean;
    parseTaskStateFn: (raw: unknown) => RunTaskState;
    usage: UsageCounters;
    definition: AgentDefinition;
    limits: BudgetLimits;
  }): Promise<ResumeReconciliationReport> {
    const {
      client,
      artifactStorage,
      run,
      ownerId,
      recoveredExpiredLease,
      parseTaskStateFn,
      usage,
    } = params;

    const events: PendingRunEvent[] = [];
    if (recoveredExpiredLease) {
      events.push(buildExpiredLeaseRecoveredEvent());
    }

    const loaded = await this.checkpointManager.loadAndValidateForResume({
      client,
      artifactStorage,
      run,
      ownerId,
    });

    if (!loaded.valid || !loaded.checkpoint) {
      events.push(
        buildCheckpointValidatedEvent({
          checkpointSequence: loaded.checkpoint?.checkpoint_sequence ?? 0,
          valid: false,
          reason: loaded.violations.join(" "),
        }),
        buildRecoveryCompletedEvent({
          succeeded: false,
          reason: `Checkpoint validation failed: ${loaded.violations.join(" ")}`,
        })
      );
      return {
        safeToContinue: false,
        reconciled: false,
        checkpointSequence: loaded.checkpoint?.checkpoint_sequence ?? 0,
        taskState: parseTaskStateFn(null),
        usage,
        events,
        failureReason: loaded.violations.join(" "),
        targetTerminalStatus: "failed",
      };
    }

    const checkpoint = loaded.checkpoint;
    const baseTaskState = parseTaskStateFn(checkpoint.task_state);

    events.push(
      buildCheckpointValidatedEvent({
        checkpointSequence: checkpoint.checkpoint_sequence,
        valid: true,
      })
    );

    const openOps = await listUnfinishedOperationsForRun(client, ownerId, run.id);
    if (openOps.length === 0 && !recoveredExpiredLease) {
      return {
        safeToContinue: true,
        reconciled: false,
        checkpointSequence: checkpoint.checkpoint_sequence,
        taskState: baseTaskState,
        usage,
        events,
      };
    }

    events.push(
      buildRecoveryStartedEvent({
        reason:
          openOps.length > 0
            ? `Reconciling ${openOps.length} unfinished operation(s) from checkpoint #${checkpoint.checkpoint_sequence}.`
            : `Restoring state after expired execution lease recovery.`,
        openOperationCount: openOps.length,
        recoveredExpiredLease,
      }),
      buildCheckpointRestoredEvent({
        checkpointSequence: checkpoint.checkpoint_sequence,
        completedStepIndex: checkpoint.completed_step_index,
      })
    );

    const [committedSteps, existingArtifacts] = await Promise.all([
      loaded.committedSteps.length > 0
        ? Promise.resolve(loaded.committedSteps)
        : listRunStepsForOwner(client, ownerId, run.id),
      artifactStorage.listArtifactsForRun(ownerId, run.id),
    ]);

    const reconciliation: CrashReconciliationResult =
      await reconcileInterruptedOperations({
        client,
        artifactStorage,
        ownerId,
        runId: run.id,
        openOperations: openOps,
        committedSteps,
        existingArtifacts,
        taskState: baseTaskState,
        usage,
      });

    events.push(...reconciliation.events);

    if (reconciliation.requiresApprovalReview) {
      events.push(
        buildRecoveryCompletedEvent({
          succeeded: false,
          reason:
            "Reconciliation halted before protected destructive operation review.",
        })
      );
      return {
        safeToContinue: false,
        reconciled: true,
        checkpointSequence: checkpoint.checkpoint_sequence,
        taskState: reconciliation.updatedTaskState,
        usage: reconciliation.updatedUsage,
        events,
        failureReason:
          "Interrupted protected operation requires explicit review before continuing.",
        targetTerminalStatus: "awaiting_approval",
      };
    }

    events.push(
      buildRecoveryCompletedEvent({
        succeeded: true,
        reason:
          reconciliation.reconciledCount > 0
            ? `Successfully reconciled ${reconciliation.reconciledCount} interrupted operation(s) (${reconciliation.reusedArtifacts.length} artifact reused).`
            : "Restored valid checkpoint after expired lease recovery.",
      })
    );

    return {
      safeToContinue: true,
      reconciled: true,
      checkpointSequence: checkpoint.checkpoint_sequence,
      taskState: reconciliation.updatedTaskState,
      usage: reconciliation.updatedUsage,
      events,
    };
  }

  evaluateRuntimeError(params: {
    error: unknown;
    operationLabel: string;
    hasRemainingBudget: boolean;
    hasUsefulCommittedWork: boolean;
    priorRecoveryAttempts: number;
    maxRecoveryAttempts: number;
    isDestructiveAction?: boolean;
  }): { decision: RecoveryDecision; event: PendingRunEvent } {
    const classified = classifyExecutionFailure(params.error);
    const decision = selectRecoveryStrategy({
      category: classified.category,
      hasRemainingBudget: params.hasRemainingBudget,
      hasUsefulCommittedWork: params.hasUsefulCommittedWork,
      priorRecoveryAttempts: params.priorRecoveryAttempts,
      maxRecoveryAttempts: params.maxRecoveryAttempts,
      isDestructiveAction: params.isDestructiveAction,
    });

    return {
      decision,
      event: buildRecoveryStrategySelectedEvent({
        category: decision.category,
        strategy: decision.strategy,
        operation: params.operationLabel,
        reason: decision.reason,
      }),
    };
  }
}
