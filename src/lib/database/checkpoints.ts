import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import { assertValidOwnerId } from "@/lib/database/ownership";
import { getRunForOwner } from "@/lib/database/runs";
import type { CheckpointRecord } from "@/types/run";

export async function listCheckpointsForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<CheckpointRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const run = await getRunForOwner(client, validOwnerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("checkpoints")
    .select("*")
    .eq("run_id", runId)
    .order("checkpoint_sequence", { ascending: true });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as CheckpointRecord[];
}

export async function getLatestCheckpointForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<CheckpointRecord | null> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const run = await getRunForOwner(client, validOwnerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("checkpoints")
    .select("*")
    .eq("run_id", runId)
    .order("checkpoint_sequence", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return data as CheckpointRecord | null;
}
