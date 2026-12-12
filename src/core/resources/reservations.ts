import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  GlobalQuotaLimits,
  SessionQuotaLimits,
} from "@/core/resources/limits";
import {
  type OperationJournalRecord,
  reconcileOperationJournalRpc,
  reserveOperationResourcesRpc,
} from "@/lib/database/usage";

export interface ResourceReservationRequest {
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
  reserveModelAttempts?: number;
  reserveToolAttempts?: number;
  reserveSearches?: number;
  reserveWebpageReads?: number;
}

export interface ResourceReservationOutcome {
  reserved: boolean;
  alreadyExists: boolean;
  scope?: "session" | "global" | "run";
  quotaMetric?: string;
  reason?: string;
  operation: OperationJournalRecord | null;
}

export async function reserveOperationCapacity(params: {
  client: SupabaseClient;
  request: ResourceReservationRequest;
  sessionLimits: SessionQuotaLimits;
  globalLimits: GlobalQuotaLimits;
}): Promise<ResourceReservationOutcome> {
  const { client, request, sessionLimits, globalLimits } = params;

  const res = await reserveOperationResourcesRpc(client, {
    runId: request.runId,
    ownerId: request.ownerId,
    leaseToken: request.leaseToken,
    stepSequence: request.stepSequence,
    operationKey: request.operationKey,
    operationType: request.operationType,
    toolName: request.toolName,
    actionFingerprint: request.actionFingerprint,
    idempotencyKey: request.idempotencyKey,
    metadata: request.metadata,
    reserveModelAttempts: request.reserveModelAttempts ?? 0,
    reserveToolAttempts: request.reserveToolAttempts ?? 0,
    reserveSearches: request.reserveSearches ?? 0,
    reserveWebpageReads: request.reserveWebpageReads ?? 0,
    sessionModelLimit: sessionLimits.maxModelAttemptsPerMinute,
    sessionSearchLimit: sessionLimits.maxSearchRequestsPerMinute,
    sessionWebpageLimit: sessionLimits.maxWebpageReadsPerMinute,
    globalModelLimit: globalLimits.maxModelAttemptsPerMinute,
    globalSearchLimit: globalLimits.maxSearchRequestsPerMinute,
    globalWebpageLimit: globalLimits.maxWebpageReadsPerMinute,
    enforceWindows: globalLimits.enforceWindows,
  });

  if (!res.reserved) {
    const scope = res.quotaScope?.startsWith("global")
      ? "global"
      : res.quotaScope === "owner_session" || res.quotaScope?.startsWith("session")
        ? "session"
        : "run";
    return {
      reserved: false,
      alreadyExists: false,
      scope,
      quotaMetric: res.quotaScope ?? undefined,
      reason: res.reason ?? "Operation resource capacity exceeded.",
      operation: null,
    };
  }

  return {
    reserved: true,
    alreadyExists: res.alreadyExists,
    operation: res.operation,
  };
}

export async function reconcileReservedOperation(params: {
  client: SupabaseClient;
  operationId: string;
  ownerId: string;
  status: "succeeded" | "failed" | "outcome_unknown";
  artifactId?: string | null;
  evidenceCount?: number;
  failureInfo?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
  tokensDelta?: number;
}): Promise<OperationJournalRecord> {
  return reconcileOperationJournalRpc(params.client, params);
}
