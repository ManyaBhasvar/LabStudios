import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import { assertRecordOwnership, assertValidOwnerId } from "@/lib/database/ownership";
import type { OperationJournalRecord } from "@/lib/database/usage";
import type { ApprovalRecord } from "@/types/approval";
import type { RunRecord, RunStatus } from "@/types/run";

export async function getApprovalForOwner(
  client: SupabaseClient,
  ownerId: string,
  approvalId: string
): Promise<ApprovalRecord | null> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const { data, error } = await client
    .from("approvals")
    .select("*")
    .eq("id", approvalId)
    .maybeSingle();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data ? assertRecordOwnership(data as ApprovalRecord, validOwnerId) : null;
}

export async function listApprovalsForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<ApprovalRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const { data, error } = await client
    .from("approvals")
    .select("*")
    .eq("owner_id", validOwnerId)
    .eq("run_id", runId)
    .order("created_at", { ascending: true });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as ApprovalRecord[];
}

export async function createOrGetPendingApprovalForOwner(
  client: SupabaseClient,
  params: {
    runId: string;
    ownerId: string;
    protectedAction: string;
    targetResource: string;
    actionPayload: Record<string, unknown>;
    actionHash: string;
    idempotencyKey: string;
    ttlSeconds?: number;
  }
): Promise<{ created: boolean; approval: ApprovalRecord }> {
  const validOwnerId = assertValidOwnerId(params.ownerId);
  const { data, error } = await client.rpc("create_or_get_pending_approval", {
    p_run_id: params.runId,
    p_owner_id: validOwnerId,
    p_protected_action: params.protectedAction,
    p_target_resource: params.targetResource,
    p_action_payload: params.actionPayload,
    p_action_hash: params.actionHash,
    p_idempotency_key: params.idempotencyKey,
    p_ttl_seconds: params.ttlSeconds ?? 900,
  });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  const parsed = data as { created: boolean; approval: ApprovalRecord };
  return {
    created: Boolean(parsed.created),
    approval: assertRecordOwnership(parsed.approval, validOwnerId),
  };
}

function mapApprovalRpcError(error: { message?: string; code?: string }): never {
  const msg = typeof error.message === "string" ? error.message : "";
  if (msg.includes("APPROVAL_NOT_FOUND")) {
    throw new DatabaseError("NOT_FOUND", "Approval request was not found.", 404);
  }
  if (msg.includes("ACTION_HASH_MISMATCH") || msg.includes("ACTION_BINDING_MISMATCH")) {
    throw new DatabaseError(
      "CONFLICT",
      "Approval action binding mismatch: action arguments or target changed.",
      409
    );
  }
  if (msg.includes("APPROVAL_EXPIRED")) {
    throw new DatabaseError("CONFLICT", "Approval request has expired.", 409);
  }
  if (msg.includes("APPROVAL_ALREADY_CONSUMED")) {
    throw new DatabaseError(
      "CONFLICT",
      "Approval has already been consumed and cannot be replayed.",
      409
    );
  }
  if (
    msg.includes("APPROVAL_NOT_PENDING") ||
    msg.includes("APPROVAL_NOT_APPROVED") ||
    msg.includes("APPROVAL_EXECUTION_CONFLICT")
  ) {
    throw new DatabaseError(
      "CONFLICT",
      `Approval state prevents this operation (${msg}).`,
      409
    );
  }
  throw sanitizeDatabaseError(error);
}

export async function decideApprovalForOwner(
  client: SupabaseClient,
  params: {
    approvalId: string;
    ownerId: string;
    decision: "approved" | "rejected";
    expectedActionHash: string;
    reason?: string;
  }
): Promise<ApprovalRecord> {
  const validOwnerId = assertValidOwnerId(params.ownerId);
  const { data, error } = await client.rpc("decide_approval_atomic", {
    p_approval_id: params.approvalId,
    p_owner_id: validOwnerId,
    p_decision: params.decision,
    p_expected_action_hash: params.expectedActionHash,
    p_reason: params.reason ?? null,
  });

  if (error) {
    mapApprovalRpcError(error);
  }

  return assertRecordOwnership(data as ApprovalRecord, validOwnerId);
}

export async function claimApprovedActionForOwner(
  client: SupabaseClient,
  params: {
    approvalId: string;
    ownerId: string;
    expectedActionHash: string;
    expectedTarget: string;
    operationKey: string;
  }
): Promise<{ approval: ApprovalRecord; operation: OperationJournalRecord }> {
  const validOwnerId = assertValidOwnerId(params.ownerId);
  const { data, error } = await client.rpc("claim_approved_action_atomic", {
    p_approval_id: params.approvalId,
    p_owner_id: validOwnerId,
    p_expected_action_hash: params.expectedActionHash,
    p_expected_target: params.expectedTarget,
    p_operation_key: params.operationKey,
  });

  if (error) {
    mapApprovalRpcError(error);
  }

  const res = data as {
    approval: ApprovalRecord;
    operation: OperationJournalRecord;
  };
  return {
    approval: assertRecordOwnership(res.approval, validOwnerId),
    operation: res.operation,
  };
}

export async function finalizeApprovedActionForOwner(
  client: SupabaseClient,
  params: {
    approvalId: string;
    ownerId: string;
    operationId: string;
    execStatus: "succeeded" | "failed" | "outcome_unknown";
    artifactDeleted: boolean;
    artifactId?: string | null;
    error?: Record<string, unknown> | null;
  }
): Promise<ApprovalRecord> {
  const validOwnerId = assertValidOwnerId(params.ownerId);
  const { data, error } = await client.rpc("finalize_approved_action", {
    p_approval_id: params.approvalId,
    p_owner_id: validOwnerId,
    p_operation_id: params.operationId,
    p_exec_status: params.execStatus,
    p_artifact_deleted: params.artifactDeleted,
    p_artifact_id: params.artifactId ?? null,
    p_error: params.error ?? null,
  });

  if (error) {
    mapApprovalRpcError(error);
  }

  return assertRecordOwnership(data as ApprovalRecord, validOwnerId);
}

export async function resumeRunFromApprovalForOwner(
  client: SupabaseClient,
  params: {
    runId: string;
    ownerId: string;
    nextStatus?: RunStatus;
    nextStage?: string;
    checkpoint?: {
      completed_step_index: number;
      harness_config: Record<string, unknown>;
      task_state: Record<string, unknown>;
    } | null;
    events?: Array<{
      event_type: string;
      message: string;
      metadata: Record<string, unknown>;
    }>;
  }
): Promise<RunRecord> {
  const validOwnerId = assertValidOwnerId(params.ownerId);
  const { data, error } = await client.rpc("resume_run_from_approval", {
    p_run_id: params.runId,
    p_owner_id: validOwnerId,
    p_next_status: params.nextStatus ?? "running",
    p_next_stage: params.nextStage ?? "evaluating",
    p_checkpoint: params.checkpoint ?? null,
    p_events: params.events ?? [],
  });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return assertRecordOwnership(data as RunRecord, validOwnerId);
}
