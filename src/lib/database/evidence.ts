import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import { assertValidOwnerId } from "@/lib/database/ownership";
import { getRunForOwner } from "@/lib/database/runs";
import {
  type CreateEvidenceInput,
  createEvidenceInputSchema,
  type EvidenceRecord,
  type VerificationStatus,
} from "@/types/evidence";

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

export async function insertEvidenceRecordsForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  inputs: CreateEvidenceInput[]
): Promise<EvidenceRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const run = await getRunForOwner(client, validOwnerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  if (inputs.length === 0) {
    return [];
  }

  const parsedRows = inputs.map((item) => {
    const validated = createEvidenceInputSchema.parse({
      ...item,
      run_id: runId,
    });
    return validated;
  });

  const { data, error } = await client
    .from("evidence")
    .insert(parsedRows)
    .select("*");

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as EvidenceRecord[];
}

export async function updateEvidenceVerificationStatusForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  evidenceId: string,
  verificationStatus: VerificationStatus,
  metadataPatch?: Record<string, unknown>
): Promise<EvidenceRecord> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const run = await getRunForOwner(client, validOwnerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data: existing, error: fetchError } = await client
    .from("evidence")
    .select("*")
    .eq("id", evidenceId)
    .eq("run_id", runId)
    .maybeSingle();

  if (fetchError) {
    throw sanitizeDatabaseError(fetchError);
  }
  if (!existing) {
    throw new DatabaseError("NOT_FOUND", "Target evidence record not found.", 404);
  }

  const mergedMeta = metadataPatch
    ? {
        ...((existing as EvidenceRecord).metadata ?? {}),
        ...metadataPatch,
      }
    : (existing as EvidenceRecord).metadata;

  const { data: updated, error: updateError } = await client
    .from("evidence")
    .update({
      verification_status: verificationStatus,
      metadata: mergedMeta,
    })
    .eq("id", evidenceId)
    .eq("run_id", runId)
    .select("*")
    .single();

  if (updateError) {
    throw sanitizeDatabaseError(updateError);
  }

  return updated as EvidenceRecord;
}
