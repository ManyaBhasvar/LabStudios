import type { SupabaseClient } from "@supabase/supabase-js";
import { ProtectedActionExecutor } from "@/core/approvals/executor";
import { getApprovalForOwner } from "@/lib/database/approvals";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { OperationJournalRecord } from "@/lib/database/usage";
import { markOperationJournalOutcome } from "@/core/recovery/operation-journal";
import type { RunTaskState, UsageCounters } from "@/core/harness/types";
import type { PendingRunEvent } from "@/core/telemetry/events";
import {
  buildExistingArtifactReusedEvent,
  buildInterruptedOperationEvent,
  buildOperationReconciledEvent,
} from "@/core/telemetry/recovery-events";
import { buildResourceUsageUncertainEvent } from "@/core/telemetry/resource-events";
import type { ArtifactRecord } from "@/types/artifact";
import type { RunStepRecord } from "@/types/run";

export interface ReconciledOperationSummary {
  operationId: string;
  operationKey: string;
  outcome: "succeeded" | "failed" | "outcome_unknown";
  reusedArtifactId: string | null;
  requiresUserReview: boolean;
}

export interface CrashReconciliationResult {
  reconciledCount: number;
  reusedArtifacts: ArtifactRecord[];
  requiresApprovalReview: boolean;
  updatedTaskState: RunTaskState;
  updatedUsage: UsageCounters;
  events: PendingRunEvent[];
  summaries: ReconciledOperationSummary[];
}

export async function reconcileInterruptedOperations(params: {
  client: SupabaseClient;
  artifactStorage: PrivateArtifactStorageService;
  ownerId: string;
  runId: string;
  openOperations: readonly OperationJournalRecord[];
  committedSteps: readonly RunStepRecord[];
  existingArtifacts: readonly ArtifactRecord[];
  taskState: RunTaskState;
  usage: UsageCounters;
}): Promise<CrashReconciliationResult> {
  const {
    client,
    artifactStorage,
    ownerId,
    runId,
    openOperations,
    committedSteps,
    existingArtifacts,
    taskState,
    usage,
  } = params;

  const events: PendingRunEvent[] = [];
  const reusedArtifacts: ArtifactRecord[] = [];
  const summaries: ReconciledOperationSummary[] = [];
  let requiresApprovalReview = false;
  let nextTaskState: RunTaskState = { ...taskState };
  let nextUsage: UsageCounters = { ...usage };

  for (const op of openOperations) {
    events.push(
      buildInterruptedOperationEvent({
        operationKey: op.operation_key,
        operationType: op.operation_type,
        toolName: op.tool_name,
      })
    );

    // 1. Check if the corresponding run step actually committed before interruption
    const committedMatch = committedSteps.find(
      (s) =>
        s.step_sequence === op.step_sequence &&
        (op.action_fingerprint === "" ||
          s.action_fingerprint === op.action_fingerprint)
    );

    if (committedMatch) {
      await markOperationJournalOutcome(client, {
        operationId: op.id,
        ownerId,
        status: committedMatch.status === "completed" ? "succeeded" : "failed",
      });
      events.push(
        buildOperationReconciledEvent({
          operationKey: op.operation_key,
          outcome: committedMatch.status === "completed" ? "succeeded" : "failed",
          strategy: "restore_committed_state",
          reason: `Reconciled "${op.operation_key}" with already committed step #${committedMatch.step_sequence}.`,
        })
      );
      summaries.push({
        operationId: op.id,
        operationKey: op.operation_key,
        outcome: committedMatch.status === "completed" ? "succeeded" : "failed",
        reusedArtifactId: null,
        requiresUserReview: false,
      });
      continue;
    }

    // 2. Scenario A — Pending before dispatch
    if (op.status === "pending") {
      await markOperationJournalOutcome(client, {
        operationId: op.id,
        ownerId,
        status: "failed",
        failureInfo: { code: "INTERRUPTED_BEFORE_DISPATCH" },
      });
      events.push(
        buildOperationReconciledEvent({
          operationKey: op.operation_key,
          outcome: "failed",
          strategy: "restore_committed_state",
          reason: `Pending operation "${op.operation_key}" was interrupted prior to external dispatch.`,
        })
      );
      summaries.push({
        operationId: op.id,
        operationKey: op.operation_key,
        outcome: "failed",
        reusedArtifactId: null,
        requiresUserReview: false,
      });
      continue;
    }

    // 3. Scenario E — Destructive / protected operation interrupted -> reconcile safely, never blindly replay
    if (
      op.operation_type === "approval_execution" ||
      op.tool_name === "delete_artifact" ||
      Boolean(op.metadata?.destructive)
    ) {
      const approvalId =
        typeof op.metadata?.approvalId === "string" ? op.metadata.approvalId : null;

      if (op.operation_type === "approval_execution" && approvalId) {
        const approval = await getApprovalForOwner(client, ownerId, approvalId);
        if (approval) {
          const executor = new ProtectedActionExecutor();
          const rec = await executor.reconcileInterruptedApprovalOperation({
            client,
            artifactStorage,
            ownerId,
            approval,
            journalOp: op,
          });
          if (rec.reconciledStatus === "succeeded") {
            nextTaskState = {
              ...nextTaskState,
              pendingApproval: null,
              generatedArtifactIds: nextTaskState.generatedArtifactIds.filter(
                (id) => id !== approval.target_resource
              ),
              observations: [
                ...nextTaskState.observations,
                {
                  stepSequence: op.step_sequence,
                  actionName: "delete_artifact",
                  status: "completed" as const,
                  summary: `Reconciled completed approved deletion for artifact ${approval.target_resource}.`,
                },
              ].slice(-20),
            };
            events.push(
              buildOperationReconciledEvent({
                operationKey: op.operation_key,
                outcome: "succeeded",
                strategy: "restore_committed_state",
                reason: `Reconciled approved deletion for ${approval.target_resource} after verifying storage removal.`,
              })
            );
            summaries.push({
              operationId: op.id,
              operationKey: op.operation_key,
              outcome: "succeeded",
              reusedArtifactId: null,
              requiresUserReview: false,
            });
            continue;
          }
        }
      }

      requiresApprovalReview = true;
      await markOperationJournalOutcome(client, {
        operationId: op.id,
        ownerId,
        status: "outcome_unknown",
        failureInfo: {
          code: "DESTRUCTIVE_INTERRUPTED",
          message: "Interrupted destructive operation requires explicit human review.",
        },
      });
      events.push(
        buildOperationReconciledEvent({
          operationKey: op.operation_key,
          outcome: "outcome_unknown",
          strategy: "stop_with_failure",
          reason: `Interrupted protected action "${op.tool_name ?? op.operation_key}" blocked pending manual review.`,
        })
      );
      summaries.push({
        operationId: op.id,
        operationKey: op.operation_key,
        outcome: "outcome_unknown",
        reusedArtifactId: null,
        requiresUserReview: true,
      });
      continue;
    }

    // 4. Scenario C & Scenario D — Artifact tool interrupted before checkpoint commit
    if (
      op.operation_type === "tool_execution" &&
      (op.tool_name === "generate_spreadsheet" ||
        op.tool_name === "generate_report") &&
      op.idempotency_key
    ) {
      const meta = op.metadata ?? {};
      const defaultExt = op.tool_name === "generate_spreadsheet" ? "xlsx" : "md";
      const defaultMime =
        op.tool_name === "generate_spreadsheet"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "text/markdown";
      const filename =
        typeof meta.filename === "string" && meta.filename.length > 0
          ? meta.filename
          : `artifact.${defaultExt}`;

      // First check if any artifact already persisted with storage_reference containing idempotency_key
      const preExisting = existingArtifacts.find(
        (a) =>
          a.status === "ready" &&
          a.storage_reference.includes(op.idempotency_key!)
      );

      const reconciled = preExisting
        ? { outcome: "existing_metadata" as const, artifact: preExisting }
        : await artifactStorage.reconcileInterruptedArtifact({
            ownerId,
            runId,
            invocationId: op.idempotency_key,
            filename,
            fileFormat:
              typeof meta.fileFormat === "string" ? meta.fileFormat : defaultExt,
            mimeType:
              typeof meta.mimeType === "string" ? meta.mimeType : defaultMime,
          });

      if (
        (reconciled.outcome === "existing_metadata" ||
          reconciled.outcome === "recovered_storage_upload") &&
        reconciled.artifact
      ) {
        const artifact = reconciled.artifact;
        reusedArtifacts.push(artifact);
        nextTaskState = {
          ...nextTaskState,
          generatedArtifactIds: Array.from(
            new Set([...nextTaskState.generatedArtifactIds, artifact.id])
          ),
          observations: [
            ...nextTaskState.observations,
            {
              stepSequence: op.step_sequence,
              actionName: op.tool_name,
              status: "completed" as const,
              summary: `Recovered existing ${artifact.file_format} artifact "${artifact.file_name}" (id=${artifact.id}, size=${artifact.file_size} bytes) from prior interrupted invocation.`,
              artifactId: artifact.id,
            },
          ].slice(-20),
        };
        nextUsage = {
          ...nextUsage,
          stepsExecuted: Math.max(nextUsage.stepsExecuted, op.step_sequence),
          logicalToolCalls: nextUsage.logicalToolCalls + 1,
          toolAttempts: nextUsage.toolAttempts + Math.max(1, op.reserved_tool_attempts),
          totalArtifactBytes:
            (nextUsage.totalArtifactBytes ?? 0) + artifact.file_size,
          recoveryOperationsUsed: (nextUsage.recoveryOperationsUsed ?? 0) + 1,
        };

        await markOperationJournalOutcome(client, {
          operationId: op.id,
          ownerId,
          status: "succeeded",
          artifactId: artifact.id,
          metadata: { reconciledVia: reconciled.outcome },
        });

        events.push(
          buildExistingArtifactReusedEvent({
            artifactId: artifact.id,
            filename: artifact.file_name,
            invocationId: op.idempotency_key,
          }),
          buildOperationReconciledEvent({
            operationKey: op.operation_key,
            outcome: "succeeded",
            strategy: "reuse_existing_artifact",
            reason: `Reconciled interrupted "${op.tool_name}" by reusing verified artifact "${artifact.file_name}" (${reconciled.outcome}).`,
          })
        );
        summaries.push({
          operationId: op.id,
          operationKey: op.operation_key,
          outcome: "succeeded",
          reusedArtifactId: artifact.id,
          requiresUserReview: false,
        });
        continue;
      }
    }

    // 5. Scenario B — Model or read operation interrupted: outcome unknown, account conservatively!
    nextUsage = {
      ...nextUsage,
      modelAttempts: nextUsage.modelAttempts + op.reserved_model_attempts,
      toolAttempts: nextUsage.toolAttempts + op.reserved_tool_attempts,
      searchesUsed: nextUsage.searchesUsed + op.reserved_searches,
      webpageReadsUsed: nextUsage.webpageReadsUsed + op.reserved_webpage_reads,
      uncertainModelAttempts:
        (nextUsage.uncertainModelAttempts ?? 0) + op.reserved_model_attempts,
      uncertainToolAttempts:
        (nextUsage.uncertainToolAttempts ?? 0) + op.reserved_tool_attempts,
      recoveryOperationsUsed: (nextUsage.recoveryOperationsUsed ?? 0) + 1,
    };

    if (op.operation_type === "tool_execution" && op.tool_name) {
      nextTaskState = {
        ...nextTaskState,
        observations: [
          ...nextTaskState.observations,
          {
            stepSequence: op.step_sequence,
            actionName: op.tool_name,
            status: "failed" as const,
            summary: `Previous "${op.tool_name}" operation (${op.operation_key}) was interrupted before commit; outcome uncertain and conservative quota preserved.`,
          },
        ].slice(-20),
      };
    }

    await markOperationJournalOutcome(client, {
      operationId: op.id,
      ownerId,
      status: "outcome_unknown",
      failureInfo: {
        code: "EXECUTION_INTERRUPTED",
        message: "Operation started prior to interruption and did not commit.",
      },
    });

    events.push(
      buildResourceUsageUncertainEvent({
        operationKey: op.operation_key,
        reason: `Preserved conservative accounting for interrupted operation "${op.operation_key}" (modelAttempts=${op.reserved_model_attempts}, toolAttempts=${op.reserved_tool_attempts}).`,
      }),
      buildOperationReconciledEvent({
        operationKey: op.operation_key,
        outcome: "outcome_unknown",
        strategy: "restore_committed_state",
        reason: `Marked interrupted "${op.operation_key}" as outcome_unknown without fabricating success or refunding uncertain quota.`,
      })
    );
    summaries.push({
      operationId: op.id,
      operationKey: op.operation_key,
      outcome: "outcome_unknown",
      reusedArtifactId: null,
      requiresUserReview: false,
    });
  }

  return {
    reconciledCount: openOperations.length,
    reusedArtifacts,
    requiresApprovalReview,
    updatedTaskState: nextTaskState,
    updatedUsage: nextUsage,
    events,
    summaries,
  };
}
