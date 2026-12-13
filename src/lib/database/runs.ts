import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import {
  assertRecordOwnership,
  assertValidOwnerId,
} from "@/lib/database/ownership";
import { getAgentForOwner } from "@/lib/database/agents";
import {
  type CheckpointRecord,
  type CreateCheckpointInput,
  type CreateRunEventInput,
  type CreateRunInput,
  type CreateRunStepInput,
  type RunEventRecord,
  type RunRecord,
  type RunStatus,
  type RunStepRecord,
  createCheckpointInputSchema,
  createRunEventInputSchema,
  createRunInputSchema,
  createRunStepInputSchema,
} from "@/types/run";

export async function createRunForOwner(
  client: SupabaseClient,
  ownerId: string,
  input: CreateRunInput
): Promise<RunRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const parsedInput = createRunInputSchema.parse(input);

  const agent = await getAgentForOwner(client, validOwnerId, parsedInput.agent_id);
  if (!agent) {
    throw new DatabaseError(
      "NOT_FOUND",
      "Target agent was not found in this workspace.",
      404
    );
  }

  const snapshot = {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    instructions: agent.instructions,
    knowledge_context: agent.knowledge_context,
    model_config: agent.model_config,
    enabled_tools: agent.enabled_tools,
    enabled_skills: agent.enabled_skills,
    output_format: agent.output_format,
    success_criteria: agent.success_criteria,
    permissions: agent.permissions,
    resource_config: agent.resource_config,
    template_id: agent.template_id,
    definition_version: agent.definition_version,
  };

  const { data, error } = await client
    .from("runs")
    .insert({
      owner_id: validOwnerId,
      agent_id: agent.id,
      agent_definition_snapshot: snapshot,
      user_request: parsedInput.user_request,
      harness_config: parsedInput.harness_config,
      harness_config_version: parsedInput.harness_config_version,
      execution_budgets: parsedInput.execution_budgets,
    })
    .select("*")
    .single();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return assertRecordOwnership(data as RunRecord, validOwnerId);
}

export async function getRunForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<RunRecord | null> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { data, error } = await client
    .from("runs")
    .select("*")
    .eq("id", runId)
    .eq("owner_id", validOwnerId)
    .maybeSingle();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data as RunRecord | null;
}

export async function listRunsForOwner(
  client: SupabaseClient,
  ownerId: string
): Promise<RunRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { data, error } = await client
    .from("runs")
    .select("*")
    .eq("owner_id", validOwnerId)
    .order("created_at", { ascending: false });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as RunRecord[];
}

export async function appendRunStepForOwner(
  client: SupabaseClient,
  ownerId: string,
  input: CreateRunStepInput
): Promise<RunStepRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const parsed = createRunStepInputSchema.parse(input);
  const run = await getRunForOwner(client, validOwnerId, parsed.run_id);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("run_steps")
    .insert(parsed)
    .select("*")
    .single();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data as RunStepRecord;
}

export async function appendRunEventForOwner(
  client: SupabaseClient,
  ownerId: string,
  input: CreateRunEventInput
): Promise<RunEventRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const parsed = createRunEventInputSchema.parse(input);
  const run = await getRunForOwner(client, validOwnerId, parsed.run_id);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("run_events")
    .insert(parsed)
    .select("*")
    .single();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data as RunEventRecord;
}

export async function appendCheckpointForOwner(
  client: SupabaseClient,
  ownerId: string,
  input: CreateCheckpointInput
): Promise<CheckpointRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const parsed = createCheckpointInputSchema.parse(input);
  const run = await getRunForOwner(client, validOwnerId, parsed.run_id);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("checkpoints")
    .insert(parsed)
    .select("*")
    .single();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data as CheckpointRecord;
}

export interface LeaseAcquisitionResult {
  acquired: boolean;
  conflictReason: "RUN_NOT_FOUND" | "RUN_NOT_ADVANCEABLE" | "LEASE_ACTIVE" | null;
  recoveredExpiredLease: boolean;
  run: RunRecord | null;
}

export async function acquireRunLeaseForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  leaseToken: string,
  leaseTtlSeconds: number = 60
): Promise<LeaseAcquisitionResult> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { data, error } = await client.rpc("acquire_run_lease", {
    p_run_id: runId,
    p_owner_id: validOwnerId,
    p_lease_token: leaseToken,
    p_lease_ttl_seconds: leaseTtlSeconds,
  });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  const payload = data as {
    acquired: boolean;
    conflict_reason:
      | "RUN_NOT_FOUND"
      | "RUN_NOT_ADVANCEABLE"
      | "LEASE_ACTIVE"
      | null;
    recovered_expired_lease?: boolean;
    run: RunRecord | null;
  };

  if (payload.run) {
    assertRecordOwnership(payload.run, validOwnerId);
  }

  return {
    acquired: payload.acquired,
    conflictReason: payload.conflict_reason,
    recoveredExpiredLease: Boolean(payload.recovered_expired_lease),
    run: payload.run,
  };
}

export async function releaseRunLeaseForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  leaseToken: string
): Promise<boolean> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { data, error } = await client.rpc("release_run_lease", {
    p_run_id: runId,
    p_owner_id: validOwnerId,
    p_lease_token: leaseToken,
  });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return Boolean(data);
}

export interface CommitRunAdvancePayload {
  runId: string;
  ownerId: string;
  leaseToken: string;
  nextStatus: RunStatus;
  nextStage: string;
  usageCounters?: Record<string, unknown>;
  totalSteps?: number;
  totalTokens?: number;
  totalToolCalls?: number;
  errorInfo?: Record<string, unknown> | null;
  markCompleted?: boolean;
  step?: {
    action_name: string;
    action_fingerprint: string;
    status: "pending" | "running" | "completed" | "failed" | "skipped";
    input_payload: Record<string, unknown>;
    output_payload: Record<string, unknown> | null;
    failure_info: Record<string, unknown> | null;
    started_at?: string;
    completed_at?: string;
  } | null;
  evidence?: Array<{
    source_url: string | null;
    excerpt: string;
    source_reference: Record<string, unknown>;
    verification_method: string;
    verification_status: string;
    retrieved_at: string;
    metadata: Record<string, unknown>;
  }>;
  events?: Array<{
    event_type: string;
    message: string;
    metadata: Record<string, unknown>;
  }>;
  checkpoint?: {
    completed_step_index: number;
    harness_config: Record<string, unknown>;
    task_state: Record<string, unknown>;
  } | null;
  harnessConfig?: Record<string, unknown> | null;
  harnessConfigVersion?: number | null;
  verificationReport?: Record<string, unknown> | null;
}

export async function commitRunAdvanceForOwner(
  client: SupabaseClient,
  payload: CommitRunAdvancePayload
): Promise<{ run: RunRecord; stepId: string | null }> {
  const validOwnerId = assertValidOwnerId(payload.ownerId);

  const { data, error } = await client.rpc("commit_run_advance", {
    p_run_id: payload.runId,
    p_owner_id: validOwnerId,
    p_lease_token: payload.leaseToken,
    p_next_status: payload.nextStatus,
    p_next_stage: payload.nextStage,
    p_usage_counters: payload.usageCounters ?? null,
    p_total_steps: payload.totalSteps ?? null,
    p_total_tokens: payload.totalTokens ?? null,
    p_total_tool_calls: payload.totalToolCalls ?? null,
    p_error_info: payload.errorInfo ?? null,
    p_mark_completed: payload.markCompleted ?? false,
    p_step: payload.step ?? null,
    p_evidence: payload.evidence ?? [],
    p_events: payload.events ?? [],
    p_checkpoint: payload.checkpoint ?? null,
    p_harness_config: payload.harnessConfig ?? null,
    p_harness_config_version: payload.harnessConfigVersion ?? null,
    p_verification_report: payload.verificationReport ?? null,
  });

  if (error) {
    if (
      typeof error.message === "string" &&
      error.message.includes("STALE_OR_INVALID_LEASE")
    ) {
      throw new DatabaseError(
        "CONFLICT",
        "Run lease is expired or no longer owned by this execution.",
        409
      );
    }
    throw sanitizeDatabaseError(error);
  }

  const result = data as { run: RunRecord; step_id: string | null };
  return {
    run: assertRecordOwnership(result.run, validOwnerId),
    stepId: result.step_id,
  };
}

export async function requestRunCancellationForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  targetStatus: "stopped" | "paused" = "stopped"
): Promise<RunRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { data, error } = await client.rpc("request_run_cancellation", {
    p_run_id: runId,
    p_owner_id: validOwnerId,
    p_target_status: targetStatus,
  });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return assertRecordOwnership(data as RunRecord, validOwnerId);
}

/**
 * Resolves the latest explicit cancellation intent ("paused" vs "stopped")
 * recorded in run_events by request_run_cancellation, defaulting conservatively
 * to "stopped" when no pause intent is found.
 */
export async function resolveRequestedCancellationTargetForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  fallbackTarget: "paused" | "stopped" = "stopped"
): Promise<"paused" | "stopped"> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const ownedRun = await getRunForOwner(client, validOwnerId, runId);
  if (!ownedRun) {
    return fallbackTarget;
  }

  const { data, error } = await client
    .from("run_events")
    .select("event_type, metadata")
    .eq("run_id", runId)
    .in("event_type", ["cancellation_requested", "run_paused", "run_stopped"])
    .order("event_sequence", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return fallbackTarget;
  }

  const row = data as {
    event_type?: string;
    metadata?: Record<string, unknown> | null;
  };
  if (row.event_type === "run_paused") {
    return "paused";
  }
  if (row.event_type === "run_stopped") {
    return "stopped";
  }
  const target = row.metadata?.target_status;
  return target === "paused" ? "paused" : target === "stopped" ? "stopped" : fallbackTarget;
}

/**
 * Clears runs.cancellation_requested after an in-flight pause/stop has settled
 * cleanly via commit_run_advance (which does not mutate cancellation_requested).
 */
export async function clearRunCancellationFlagForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<RunRecord | null> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const { data, error } = await client
    .from("runs")
    .update({ cancellation_requested: false })
    .eq("id", runId)
    .eq("owner_id", validOwnerId)
    .select("*")
    .maybeSingle();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data ? assertRecordOwnership(data as RunRecord, validOwnerId) : null;
}
