import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import { assertValidOwnerId } from "@/lib/database/ownership";

export interface ResourceUsageWindowRecord {
  scope_type: "owner_session" | "global";
  scope_key: string;
  window_start: string;
  model_attempts: number;
  search_requests: number;
  webpage_reads: number;
  total_external_calls: number;
  total_tokens: number;
}

export async function countActiveRunsForOwner(
  client: SupabaseClient,
  ownerId: string
): Promise<number> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const { data, error } = await client
    .from("runs")
    .select("id")
    .eq("owner_id", validOwnerId)
    .in("status", ["pending", "running", "paused", "awaiting_input", "awaiting_approval"]);

  if (error) {
    throw sanitizeDatabaseError(error);
  }
  return Array.isArray(data) ? data.length : 0;
}

export async function countRecentRunsForOwner(
  client: SupabaseClient,
  ownerId: string,
  sinceIso: string
): Promise<number> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const { data, error } = await client
    .from("runs")
    .select("id")
    .eq("owner_id", validOwnerId)
    .gte("created_at", sinceIso);

  if (error) {
    throw sanitizeDatabaseError(error);
  }
  return Array.isArray(data) ? data.length : 0;
}

export async function getCurrentUsageWindow(
  client: SupabaseClient,
  scopeType: "owner_session" | "global",
  scopeKey: string
): Promise<ResourceUsageWindowRecord | null> {
  if (scopeType === "owner_session") {
    assertValidOwnerId(scopeKey);
  }

  const { data, error } = await client
    .from("resource_usage_windows")
    .select("*")
    .eq("scope_type", scopeType)
    .eq("scope_key", scopeKey)
    .order("window_start", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw sanitizeDatabaseError(error);
  }
  return data as ResourceUsageWindowRecord | null;
}

export interface ReserveOperationResourcesInput {
  runId: string;
  ownerId: string;
  leaseToken: string;
  stepSequence: number;
  operationKey: string;
  operationType: "planning" | "model_decision" | "tool_execution" | "replanning";
  toolName?: string | null;
  actionFingerprint?: string;
  idempotencyKey?: string | null;
  metadata?: Record<string, unknown>;
  reserveModelAttempts: number;
  reserveToolAttempts: number;
  reserveSearches: number;
  reserveWebpageReads: number;
  sessionModelLimit: number;
  sessionSearchLimit: number;
  sessionWebpageLimit: number;
  globalModelLimit: number;
  globalSearchLimit: number;
  globalWebpageLimit: number;
  enforceWindows: boolean;
}

export interface OperationJournalRecord {
  id: string;
  owner_id: string;
  run_id: string;
  step_sequence: number;
  operation_key: string;
  operation_type: "planning" | "model_decision" | "tool_execution" | "replanning" | "approval_execution";
  tool_name: string | null;
  action_fingerprint: string;
  idempotency_key: string | null;
  status: "pending" | "started" | "succeeded" | "failed" | "outcome_unknown";
  reserved_model_attempts: number;
  reserved_tool_attempts: number;
  reserved_searches: number;
  reserved_webpage_reads: number;
  artifact_id: string | null;
  evidence_count: number;
  failure_info: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReserveOperationResult {
  reserved: boolean;
  alreadyExists: boolean;
  quotaScope: string | null;
  reason: string | null;
  operation: OperationJournalRecord | null;
}

export async function reserveOperationResourcesRpc(
  client: SupabaseClient,
  input: ReserveOperationResourcesInput
): Promise<ReserveOperationResult> {
  const validOwnerId = assertValidOwnerId(input.ownerId);

  const { data, error } = await client.rpc("reserve_operation_resources", {
    p_run_id: input.runId,
    p_owner_id: validOwnerId,
    p_lease_token: input.leaseToken,
    p_step_sequence: input.stepSequence,
    p_operation_key: input.operationKey,
    p_operation_type: input.operationType,
    p_tool_name: input.toolName ?? null,
    p_action_fingerprint: input.actionFingerprint ?? "",
    p_idempotency_key: input.idempotencyKey ?? null,
    p_metadata: input.metadata ?? {},
    p_reserve_model_attempts: input.reserveModelAttempts,
    p_reserve_tool_attempts: input.reserveToolAttempts,
    p_reserve_searches: input.reserveSearches,
    p_reserve_webpage_reads: input.reserveWebpageReads,
    p_session_model_limit: input.sessionModelLimit,
    p_session_search_limit: input.sessionSearchLimit,
    p_session_webpage_limit: input.sessionWebpageLimit,
    p_global_model_limit: input.globalModelLimit,
    p_global_search_limit: input.globalSearchLimit,
    p_global_webpage_limit: input.globalWebpageLimit,
    p_enforce_windows: input.enforceWindows,
  });

  if (error) {
    if (
      typeof error.message === "string" &&
      error.message.includes("STALE_OR_INVALID_LEASE")
    ) {
      throw new DatabaseError(
        "CONFLICT",
        "Run lease expired or is invalid during resource reservation.",
        409
      );
    }
    throw sanitizeDatabaseError(error);
  }

  const raw = data as {
    reserved: boolean;
    already_exists: boolean;
    quota_scope: string | null;
    reason: string | null;
    operation: OperationJournalRecord | null;
  };

  return {
    reserved: raw.reserved,
    alreadyExists: raw.already_exists,
    quotaScope: raw.quota_scope,
    reason: raw.reason,
    operation: raw.operation,
  };
}

export async function reconcileOperationJournalRpc(
  client: SupabaseClient,
  params: {
    operationId: string;
    ownerId: string;
    status: "pending" | "started" | "succeeded" | "failed" | "outcome_unknown";
    artifactId?: string | null;
    evidenceCount?: number;
    failureInfo?: Record<string, unknown> | null;
    metadata?: Record<string, unknown>;
    tokensDelta?: number;
  }
): Promise<OperationJournalRecord> {
  const validOwnerId = assertValidOwnerId(params.ownerId);
  const { data, error } = await client.rpc("reconcile_operation_journal", {
    p_operation_id: params.operationId,
    p_owner_id: validOwnerId,
    p_status: params.status,
    p_artifact_id: params.artifactId ?? null,
    p_evidence_count: params.evidenceCount ?? null,
    p_failure_info: params.failureInfo ?? null,
    p_metadata: params.metadata ?? null,
    p_tokens_delta: Math.max(0, Math.floor(params.tokensDelta ?? 0)),
  });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data as OperationJournalRecord;
}
