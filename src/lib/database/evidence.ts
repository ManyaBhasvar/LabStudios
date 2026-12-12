import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import { assertValidOwnerId } from "@/lib/database/ownership";
import { getRunForOwner } from "@/lib/database/runs";
import type { EvidenceRecord } from "@/types/evidence";

export async function listEvidenceForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<EvidenceRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const run = await getRunForOwner(client, validOwnerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("evidence")
    .select("*")
    .eq("run_id", runId)
    .order("retrieved_at", { ascending: true });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as EvidenceRecord[];
}
