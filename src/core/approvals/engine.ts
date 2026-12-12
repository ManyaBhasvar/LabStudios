import type { SupabaseClient } from "@supabase/supabase-js";
import type { AgentDefinition } from "@/core/harness/types";
import {
  canonicalizeProtectedPayload,
  computeApprovalActionHash,
} from "@/core/approvals/action-binding";
import {
  ProtectedActionExecutor,
  type ProtectedActionExecutionResult,
} from "@/core/approvals/executor";
import {
  type ApprovalDecisionInput,
  approvalDecisionInputSchema,
  deleteArtifactActionPayloadSchema,
} from "@/core/approvals/schemas";
import { SafetyKernel } from "@/core/safety/kernel";
import type { PendingRunEvent } from "@/core/telemetry/events";
import {
  buildApprovalExpiredEvent,
  buildPolicyViolationBlockedEvent,
} from "@/core/telemetry/safety-events";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import {
  createOrGetPendingApprovalForOwner,
  decideApprovalForOwner,
  getApprovalForOwner,
  listApprovalsForOwner,
} from "@/lib/database/approvals";
import { DatabaseError } from "@/lib/database/errors";
import {
  validateRequestOrigin,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";
import type { ApprovalRecord } from "@/types/approval";

export interface ApprovalRequestResult {
  allowedToRequest: boolean;
  reusedExisting: boolean;
  approval?: ApprovalRecord;
  blockCode?: string;
  blockReason?: string;
  events: PendingRunEvent[];
}

export class HumanApprovalEngine {
  private readonly safetyKernel = new SafetyKernel();
  private readonly executor = new ProtectedActionExecutor();

  async requestProtectedActionApproval(params: {
    client: SupabaseClient;
    artifactStorage: PrivateArtifactStorageService;
    ownerId: string;
    runId: string;
    definition: AgentDefinition;
    protectedAction: string;
    rawArguments: Record<string, unknown>;
    idempotencySeed: string;
    rejectedApprovalHashes?: readonly string[];
    ttlSeconds?: number;
  }): Promise<ApprovalRequestResult> {
    const {
      client,
      artifactStorage,
      ownerId,
      runId,
      definition,
      protectedAction,
      rawArguments,
      idempotencySeed,
      rejectedApprovalHashes = [],
      ttlSeconds = 900,
    } = params;

    if (protectedAction !== "delete_artifact") {
      const reason = `Protected tool "${protectedAction}" is not permitted for human approval workflows.`;
      return {
        allowedToRequest: false,
        reusedExisting: false,
        blockCode: "UNSUPPORTED_PROTECTED_ACTION",
        blockReason: reason,
        events: [
          buildPolicyViolationBlockedEvent({
            policyCode: "UNSUPPORTED_PROTECTED_ACTION",
            toolName: protectedAction,
            reason,
          }),
        ],
      };
    }

    const parsedArgs = deleteArtifactActionPayloadSchema.safeParse(rawArguments);
    if (!parsedArgs.success) {
      const reason = `Invalid delete_artifact arguments: ${parsedArgs.error.issues.map((i) => i.message).join("; ")}`;
      return {
        allowedToRequest: false,
        reusedExisting: false,
        blockCode: "INVALID_TOOL_INPUT",
        blockReason: reason,
        events: [
          buildPolicyViolationBlockedEvent({
            policyCode: "INVALID_TOOL_INPUT",
            toolName: "delete_artifact",
            reason,
          }),
        ],
      };
    }

    const artifact = await artifactStorage.getArtifactMetadata(
      ownerId,
      parsedArgs.data.artifactId
    );
    if (!artifact || artifact.run_id !== runId || artifact.status !== "ready") {
      const reason =
        "Target artifact does not exist, belongs to another run/workspace, or is not ready for deletion.";
      return {
        allowedToRequest: false,
        reusedExisting: false,
        blockCode: "UNAUTHORIZED_TARGET_ARTIFACT",
        blockReason: reason,
        events: [
          buildPolicyViolationBlockedEvent({
            policyCode: "UNAUTHORIZED_TARGET_ARTIFACT",
            toolName: "delete_artifact",
            reason,
          }),
        ],
      };
    }

    const policyCheck = this.safetyKernel.validateProtectedActionApprovalEligibility({
      trustedOwnerId: ownerId,
      resourceOwnerId: artifact.owner_id,
      toolId: "delete_artifact",
      argumentsObj: parsedArgs.data,
      definition,
    });
    if (!policyCheck.allowed) {
      return {
        allowedToRequest: false,
        reusedExisting: false,
        blockCode: policyCheck.code,
        blockReason: policyCheck.reason,
        events: [
          buildPolicyViolationBlockedEvent({
            policyCode: policyCheck.code ?? "PERMISSION_DENIED",
            toolName: "delete_artifact",
            reason: policyCheck.reason ?? "Permission denied.",
          }),
        ],
      };
    }

    const canonicalPayload = canonicalizeProtectedPayload(
      "delete_artifact",
      parsedArgs.data
    );
    const actionHash = computeApprovalActionHash({
      ownerId,
      runId,
      protectedAction: "delete_artifact",
      targetResource: artifact.id,
      canonicalPayload,
    });

    // Block re-requesting an action identical to a previously rejected approval in this run
    const existingApprovals = await listApprovalsForOwner(client, ownerId, runId);
    const priorRejected = existingApprovals.find(
      (a) => a.action_hash === actionHash && a.status === "rejected"
    );
    if (priorRejected || rejectedApprovalHashes.includes(actionHash)) {
      const reason =
        "Action matches a previously rejected human approval request and cannot be re-proposed automatically.";
      return {
        allowedToRequest: false,
        reusedExisting: false,
        blockCode: "APPROVAL_PREVIOUSLY_REJECTED",
        blockReason: reason,
        events: [
          buildPolicyViolationBlockedEvent({
            policyCode: "APPROVAL_PREVIOUSLY_REJECTED",
            toolName: "delete_artifact",
            reason,
          }),
        ],
      };
    }

    const createdRes = await createOrGetPendingApprovalForOwner(client, {
      runId,
      ownerId,
      protectedAction: "delete_artifact",
      targetResource: artifact.id,
      actionPayload: canonicalPayload,
      actionHash,
      idempotencyKey: `${runId}-${actionHash.slice(0, 16)}-${idempotencySeed}`,
      ttlSeconds,
    });

    return {
      allowedToRequest: true,
      reusedExisting: !createdRes.created,
      approval: createdRes.approval,
      events: [],
    };
  }

  async submitApprovalDecision(
    params: ApprovalDecisionInput & {
      client: SupabaseClient;
      httpRequest?: Request;
      signedSessionToken?: string;
    }
  ): Promise<ApprovalRecord> {
    if (params.httpRequest) {
      const originCheck = validateRequestOrigin(params.httpRequest);
      if (!originCheck.ok) {
        throw new DatabaseError("FORBIDDEN_OWNERSHIP", originCheck.reason, 403);
      }
    }

    if (params.signedSessionToken) {
      const sessionRes = await verifySignedDemoSession(params.signedSessionToken);
      if (!sessionRes.valid || sessionRes.session.ownerId !== params.ownerId) {
        throw new DatabaseError(
          "FORBIDDEN_OWNERSHIP",
          "Invalid or mismatched signed demo-session identity for approval decision.",
          403
        );
      }
    }

    const parsed = approvalDecisionInputSchema.parse(params);
    return decideApprovalForOwner(params.client, {
      approvalId: parsed.approvalId,
      ownerId: parsed.ownerId,
      decision: parsed.decision,
      expectedActionHash: parsed.expectedActionHash,
      reason: parsed.reason,
    });
  }

  async executeApprovedAction(params: {
    client: SupabaseClient;
    artifactStorage: PrivateArtifactStorageService;
    ownerId: string;
    approvalId: string;
    expectedActionHash?: string;
    targetArtifactId?: string;
  }): Promise<ProtectedActionExecutionResult> {
    return this.executor.executeApprovedDeleteArtifact(params);
  }

  async checkPendingApprovalsOnResume(params: {
    client: SupabaseClient;
    ownerId: string;
    runId: string;
  }): Promise<{
    hasActivePendingApproval: boolean;
    activePendingApproval: ApprovalRecord | null;
    approvedAwaitingExecution: ApprovalRecord | null;
    expiredApprovals: ApprovalRecord[];
    events: PendingRunEvent[];
  }> {
    const { client, ownerId, runId } = params;
    const approvals = await listApprovalsForOwner(client, ownerId, runId);
    const nowMs = Date.now();
    const expiredApprovals: ApprovalRecord[] = [];
    const events: PendingRunEvent[] = [];

    let activePending: ApprovalRecord | null = null;
    let approvedReady: ApprovalRecord | null = null;

    for (const app of approvals) {
      if (app.status === "pending" && new Date(app.expires_at).getTime() <= nowMs) {
        await client
          .from("approvals")
          .update({ status: "expired" })
          .eq("id", app.id)
          .eq("owner_id", ownerId);
        expiredApprovals.push({ ...app, status: "expired" });
        events.push(
          buildApprovalExpiredEvent({
            approvalId: app.id,
            protectedAction: app.protected_action,
            targetResource: app.target_resource,
          })
        );
        continue;
      }

      if (app.status === "pending") {
        activePending = app;
      } else if (
        app.status === "approved" &&
        app.execution_status === "not_started" &&
        new Date(app.expires_at).getTime() > nowMs
      ) {
        approvedReady = app;
      }
    }

    return {
      hasActivePendingApproval: activePending !== null,
      activePendingApproval: activePending,
      approvedAwaitingExecution: approvedReady,
      expiredApprovals,
      events,
    };
  }

  async getApproval(
    client: SupabaseClient,
    ownerId: string,
    approvalId: string
  ): Promise<ApprovalRecord | null> {
    return getApprovalForOwner(client, ownerId, approvalId);
  }

  async listRunApprovals(
    client: SupabaseClient,
    ownerId: string,
    runId: string
  ): Promise<ApprovalRecord[]> {
    return listApprovalsForOwner(client, ownerId, runId);
  }
}
