import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import { assertValidOwnerId } from "@/lib/database/ownership";
import { getRunForOwner } from "@/lib/database/runs";
import type { RunStepRecord } from "@/types/run";

export async function listRunStepsForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<RunStepRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const run = await getRunForOwner(client, validOwnerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("run_steps")
    .select("*")
    .eq("run_id", runId)
    .order("step_sequence", { ascending: true });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as RunStepRecord[];
}
