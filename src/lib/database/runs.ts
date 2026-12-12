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
