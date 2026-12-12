import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";
import { assertValidOwnerId } from "@/lib/database/ownership";
import { getRunForOwner } from "@/lib/database/runs";
import {
  type OperationJournalRecord,
  reconcileOperationJournalRpc,
} from "@/lib/database/usage";

export async function listOperationsForRun(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<OperationJournalRecord[]> {
  const validOwnerId = assertValidOwnerId(ownerId);
  const run = await getRunForOwner(client, validOwnerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run not found.", 404);
  }

  const { data, error } = await client
    .from("operation_journal")
    .select("*")
    .eq("run_id", runId)
    .eq("owner_id", validOwnerId)
    .order("created_at", { ascending: true });

  if (error) {
    throw sanitizeDatabaseError(error);
  }

  return (data ?? []) as OperationJournalRecord[];
}

export async function listUnfinishedOperationsForRun(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<OperationJournalRecord[]> {
  const ops = await listOperationsForRun(client, ownerId, runId);
  return ops.filter(
    (op) =>
      op.status === "pending" ||
      op.status === "started" ||
      op.status === "outcome_unknown"
  );
}

export async function markOperationJournalOutcome(
  client: SupabaseClient,
  params: {
    operationId: string;
    ownerId: string;
    status: "succeeded" | "failed" | "outcome_unknown";
    artifactId?: string | null;
    evidenceCount?: number;
    failureInfo?: Record<string, unknown> | null;
    metadata?: Record<string, unknown>;
    tokensDelta?: number;
  }
): Promise<OperationJournalRecord> {
  return reconcileOperationJournalRpc(client, params);
}
