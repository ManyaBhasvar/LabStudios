import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import {
  assertRecordOwnership,
  assertValidOwnerId,
} from "@/lib/database/ownership";
import {
  type AgentRecord,
  type CreateAgentInput,
  type UpdateAgentInput,
  createAgentInputSchema,
  updateAgentInputSchema,
} from "@/types/agent";

export async function createAgentForOwner(
  client: SupabaseClient,
  ownerId: string,
  input: CreateAgentInput
): Promise<AgentRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const parsedInput = createAgentInputSchema.parse(input);

  const { data, error } = await client
    .from("agents")
    .insert({
      ...parsedInput,
      owner_id: validOwnerId,
    })
    .select("*")
    .single();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return assertRecordOwnership(data as AgentRecord, validOwnerId);
}

export async function getAgentForOwner(
  client: SupabaseClient,
  ownerId: string,
  agentId: string
): Promise<AgentRecord | null> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { data, error } = await client
    .from("agents")
    .select("*")
    .eq("id", agentId)
    .eq("owner_id", validOwnerId)
    .maybeSingle();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data as AgentRecord | null;
}

export async function listAgentsForOwner(
  client: SupabaseClient,
  ownerId: string
): Promise<AgentRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { data, error } = await client
    .from("agents")
    .select("*")
    .eq("owner_id", validOwnerId)
    .order("created_at", { ascending: false });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as AgentRecord[];
}

export async function updateAgentForOwner(
  client: SupabaseClient,
  ownerId: string,
  agentId: string,
  input: UpdateAgentInput,
  options?: { expectedUpdatedAt?: string }
): Promise<AgentRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const parsedInput = updateAgentInputSchema.parse(input);

  let query = client
    .from("agents")
    .update(parsedInput)
    .eq("id", agentId)
    .eq("owner_id", validOwnerId);

  if (options?.expectedUpdatedAt) {
    query = query.eq("updated_at", options.expectedUpdatedAt);
  }

  const { data, error } = await query.select("*").maybeSingle();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  if (!data && options?.expectedUpdatedAt) {
    const existing = await getAgentForOwner(client, validOwnerId, agentId);
    if (existing) {
      throw new DatabaseError(
        "CONFLICT",
        "This agent was modified in another session. Reload before saving your changes.",
        409
      );
    }
  }

  return assertRecordOwnership(data as AgentRecord | null, validOwnerId);
}

export async function deleteAgentForOwner(
  client: SupabaseClient,
  ownerId: string,
  agentId: string
): Promise<void> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const { error } = await client
    .from("agents")
    .delete()
    .eq("id", agentId)
    .eq("owner_id", validOwnerId);

  if (error) {
    throw sanitizeDatabaseError(error);
  }
}
