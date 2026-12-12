import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAgentDefinitionFromRecord } from "@/core/harness/schemas";
import { verifyExactApprovalBinding } from "@/core/approvals/action-binding";
import { SafetyKernel } from "@/core/safety/kernel";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import {
  claimApprovedActionForOwner,
  finalizeApprovedActionForOwner,
  getApprovalForOwner,
} from "@/lib/database/approvals";
import { DatabaseError } from "@/lib/database/errors";
import { getRunForOwner } from "@/lib/database/runs";
import type { OperationJournalRecord } from "@/lib/database/usage";
import type { ApprovalRecord } from "@/types/approval";

export interface ProtectedActionExecutionResult {
  executed: boolean;
  approval: ApprovalRecord;
  operationId: string;
  deletedArtifactId: string;
  outcome: "succeeded" | "failed" | "outcome_unknown";
  message: string;
}

export class ProtectedActionExecutor {
  private readonly safetyKernel = new SafetyKernel();

  async executeApprovedDeleteArtifact(params: {
    client: SupabaseClient;
    artifactStorage: PrivateArtifactStorageService;
    ownerId: string;
    approvalId: string;
    expectedActionHash?: string;
    targetArtifactId?: string;
  }): Promise<ProtectedActionExecutionResult> {
    const {
      client,
      artifactStorage,
      ownerId,
      approvalId,
      expectedActionHash,
      targetArtifactId,
    } = params;

    const approval = await getApprovalForOwner(client, ownerId, approvalId);
    if (!approval) {
      throw new DatabaseError("NOT_FOUND", "Approval record was not found.", 404);
    }

    if (approval.protected_action !== "delete_artifact") {
      throw new DatabaseError(
        "CONSTRAINT_VIOLATION",
        `Unsupported protected action "${approval.protected_action}".`,
        400
      );
    }

    const expectedHash = expectedActionHash ?? approval.action_hash;
    const expectedTarget = targetArtifactId ?? approval.target_resource;

    if (expectedActionHash && approval.action_hash !== expectedActionHash) {
      throw new DatabaseError(
        "CONFLICT",
        "Expected action hash does not match approved action binding.",
        409
      );
    }

    const bindingCheck = verifyExactApprovalBinding(approval, {
      ownerId,
      runId: approval.run_id,
      protectedAction: "delete_artifact",
      targetResource: expectedTarget,
    });
    if (!bindingCheck.valid) {
      throw new DatabaseError(
        "CONFLICT",
        bindingCheck.reason ?? "Approval binding verification failed.",
        409
      );
    }

    if (approval.status === "consumed" || approval.consumed_at !== null) {
      throw new DatabaseError(
        "CONFLICT",
        "Approval has already been consumed and cannot be replayed.",
        409
      );
    }
    if (approval.status !== "approved") {
      throw new DatabaseError(
        "CONFLICT",
        `Approval is in status "${approval.status}" and is not approved for execution.`,
        409
      );
    }
    if (new Date(approval.expires_at).getTime() <= Date.now()) {
      throw new DatabaseError("CONFLICT", "Approval has expired before execution.", 409);
    }

    const run = await getRunForOwner(client, ownerId, approval.run_id);
    if (!run) {
      throw new DatabaseError("NOT_FOUND", "Associated run not found.", 404);
    }
    const definition = parseAgentDefinitionFromRecord(
      run.agent_definition_snapshot,
      ownerId
    );

    const artifact = await artifactStorage.getArtifactMetadata(
      ownerId,
      expectedTarget
    );
    if (!artifact || artifact.run_id !== approval.run_id) {
      throw new DatabaseError(
        "NOT_FOUND",
        "Approved target artifact no longer exists in this run.",
        404
      );
    }
    if (artifact.status !== "ready") {
      throw new DatabaseError(
        "CONFLICT",
        `Approved target artifact is in status "${artifact.status}" and cannot be deleted.`,
        409
      );
    }

    const policyCheck = this.safetyKernel.validateProtectedActionApprovalEligibility({
      trustedOwnerId: ownerId,
      resourceOwnerId: artifact.owner_id,
      toolId: "delete_artifact",
      argumentsObj: approval.action_payload,
      definition,
    });
    if (!policyCheck.allowed) {
      throw new DatabaseError(
        "FORBIDDEN_OWNERSHIP",
        policyCheck.reason ?? "Protected action violates platform safety policy.",
        403
      );
    }

    // Atomically claim approval (status -> consumed, execution_status -> started) & write journal entry
    const claim = await claimApprovedActionForOwner(client, {
      approvalId: approval.id,
      ownerId,
      expectedActionHash: expectedHash,
      expectedTarget,
      operationKey: `approval-exec-${approval.id}`,
    });

    try {
      const delOutcome = await artifactStorage.deleteApprovedArtifact({
        ownerId,
        runId: approval.run_id,
        artifactId: expectedTarget,
      });

      const finalStatus =
        delOutcome.deletedFromStorage && delOutcome.deletedMetadata
          ? "succeeded"
          : delOutcome.deletedFromStorage
            ? "outcome_unknown"
            : "failed";

      const finalized = await finalizeApprovedActionForOwner(client, {
        approvalId: approval.id,
        ownerId,
        operationId: claim.operation.id,
        execStatus: finalStatus,
        artifactDeleted: delOutcome.deletedFromStorage,
        artifactId: expectedTarget,
        error: delOutcome.errorMessage
          ? { message: delOutcome.errorMessage }
          : null,
      });

      return {
        executed: finalStatus === "succeeded",
        approval: finalized,
        operationId: claim.operation.id,
        deletedArtifactId: expectedTarget,
        outcome: finalStatus,
        message:
          finalStatus === "succeeded"
            ? `Artifact "${artifact.file_name}" (${expectedTarget}) was explicitly approved and permanently removed from private storage.`
            : `Deletion ended with status "${finalStatus}": ${delOutcome.errorMessage ?? "partial outcome"}.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown deletion exception";
      const finalized = await finalizeApprovedActionForOwner(client, {
        approvalId: approval.id,
        ownerId,
        operationId: claim.operation.id,
        execStatus: "outcome_unknown",
        artifactDeleted: false,
        artifactId: expectedTarget,
        error: { message: msg.slice(0, 300) },
      });

      return {
        executed: false,
        approval: finalized,
        operationId: claim.operation.id,
        deletedArtifactId: expectedTarget,
        outcome: "outcome_unknown",
        message: `Interrupted approved deletion recorded as outcome_unknown without blind replay: ${msg}`,
      };
    }
  }

  /**
   * Reconciles an interrupted protected action operation safely without blind deletion replay.
   */
  async reconcileInterruptedApprovalOperation(params: {
    client: SupabaseClient;
    artifactStorage: PrivateArtifactStorageService;
    ownerId: string;
    approval: ApprovalRecord;
    journalOp: OperationJournalRecord;
  }): Promise<{ reconciledStatus: "succeeded" | "outcome_unknown"; requiresUserReview: boolean }> {
    const { client, artifactStorage, ownerId, approval, journalOp } = params;
    const artifact = await artifactStorage.getArtifactMetadata(
      ownerId,
      approval.target_resource
    );

    if (!artifact || artifact.status === "deleted") {
      await finalizeApprovedActionForOwner(client, {
        approvalId: approval.id,
        ownerId,
        operationId: journalOp.id,
        execStatus: "succeeded",
        artifactDeleted: true,
        artifactId: approval.target_resource,
      });
      return { reconciledStatus: "succeeded", requiresUserReview: false };
    }

    const storageStillPresent = await artifactStorage.verifyStorageObjectExists(
      ownerId,
      artifact.storage_reference
    );

    if (!storageStillPresent) {
      // Storage removal had already happened prior to crash -> sync metadata cleanly without re-deleting.
      await finalizeApprovedActionForOwner(client, {
        approvalId: approval.id,
        ownerId,
        operationId: journalOp.id,
        execStatus: "succeeded",
        artifactDeleted: true,
        artifactId: artifact.id,
      });
      return { reconciledStatus: "succeeded", requiresUserReview: false };
    }

    await finalizeApprovedActionForOwner(client, {
      approvalId: approval.id,
      ownerId,
      operationId: journalOp.id,
      execStatus: "outcome_unknown",
      artifactDeleted: false,
      artifactId: artifact.id,
      error: {
        code: "INTERRUPTED_PROTECTED_ACTION",
        message: "Approved deletion was interrupted while storage object still exists; requires manual review.",
      },
    });
    return { reconciledStatus: "outcome_unknown", requiresUserReview: true };
  }
}
