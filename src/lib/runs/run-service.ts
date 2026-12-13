import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import { isTerminalRunStatus } from "@/core/harness/state-machine";
import { DatabaseError } from "@/lib/database/errors";
import { getRunForOwner, listRunsForOwner } from "@/lib/database/runs";
import { AgentRunValidationError } from "@/lib/runs/api-helpers";
import {
  buildWorkspaceRunDetail,
  mapRunToSummary,
} from "@/lib/runs/run-read-model";
import {
  createRunSubmissionSchema,
  findUnexpectedPrivilegedRunFields,
  submitRunInputSchema,
  type AdvanceWorkspaceRunResult,
  type WorkspaceRunDetail,
  type WorkspaceRunSummary,
} from "@/lib/runs/schemas";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Singleflight in-memory guard preventing duplicate concurrent starts for the same clientSubmissionId.
const inflightStarts = new Map<string, Promise<WorkspaceRunDetail>>();

export interface RunServiceDeps {
  client?: SupabaseClient;
  orchestrator?: CoreAgentOrchestrator;
}

function getOrchestrator(deps: RunServiceDeps): {
  client: SupabaseClient;
  orchestrator: CoreAgentOrchestrator;
} {
  const client = deps.client ?? createServerSupabaseClient();
  // Public runs MUST always execute via Dynamic Harness ("dynamic"), never selectable Basic mode.
  const orchestrator =
    deps.orchestrator ??
    new CoreAgentOrchestrator({
      supabaseClient: client,
      executionMode: "dynamic",
    });
  return { client, orchestrator };
}

function assertSafeRunPayloadObject(rawPayload: unknown): Record<string, unknown> {
  if (
    typeof rawPayload !== "object" ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    throw new AgentRunValidationError("Request payload must be a JSON object.");
  }

  const privileged = findUnexpectedPrivilegedRunFields(rawPayload);
  if (privileged.length > 0) {
    throw new AgentRunValidationError(
      `Protected or privileged field(s) cannot be specified: ${privileged.join(", ")}.`,
      { _form: [`Rejected privileged field(s): ${privileged.join(", ")}.`] }
    );
  }

  return rawPayload as Record<string, unknown>;
}

async function findExistingRunByClientSubmission(
  client: SupabaseClient,
  ownerId: string,
  agentId: string,
  clientSubmissionId: string
): Promise<string | null> {
  const ownerRuns = await listRunsForOwner(client, ownerId);
  const candidateIds = ownerRuns
    .filter((r) => r.agent_id === agentId)
    .slice(0, 15)
    .map((r) => r.id);

  if (candidateIds.length === 0) {
    return null;
  }

  const { data } = await client
    .from("run_events")
    .select("run_id")
    .in("run_id", candidateIds)
    .eq("event_type", "run_created")
    .contains("metadata", { clientSubmissionId })
    .limit(1)
    .maybeSingle();

  return data && typeof data.run_id === "string" ? data.run_id : null;
}

export async function listWorkspaceRunsForOwner(
  ownerId: string,
  agentId?: string,
  deps: RunServiceDeps = {}
): Promise<WorkspaceRunSummary[]> {
  const client = deps.client ?? createServerSupabaseClient();
  const runs = await listRunsForOwner(client, ownerId);
  const filtered = agentId
    ? UUID_REGEX.test(agentId)
      ? runs.filter((r) => r.agent_id === agentId)
      : []
    : runs;
  return filtered.slice(0, 40).map(mapRunToSummary);
}

export async function getWorkspaceRunForOwner(
  ownerId: string,
  runId: string,
  deps: RunServiceDeps = {}
): Promise<WorkspaceRunDetail> {
  if (UUID_REGEX.test(runId)) {
    const client = deps.client ?? createServerSupabaseClient();
    const existing = await getRunForOwner(client, ownerId, runId);
    if (existing && existing.status === "running" && existing.cancellation_requested) {
      const hasActiveLease = Boolean(
        existing.execution_lease_token &&
          existing.execution_lease_expires_at &&
          Date.parse(existing.execution_lease_expires_at) > Date.now()
      );
      if (!hasActiveLease) {
        const { orchestrator } = getOrchestrator({ ...deps, client });
        await orchestrator.reconcileStaleCancellationIfLeaseExpired(
          runId,
          ownerId
        );
      }
    }
    return buildWorkspaceRunDetail(client, ownerId, runId);
  }
  const client = deps.client ?? createServerSupabaseClient();
  return buildWorkspaceRunDetail(client, ownerId, runId);
}

export async function createWorkspaceRun(
  ownerId: string,
  rawPayload: unknown,
  deps: RunServiceDeps = {}
): Promise<{ created: boolean; run: WorkspaceRunDetail }> {
  assertSafeRunPayloadObject(rawPayload);

  const parsed = createRunSubmissionSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.length > 0 ? String(issue.path[0]) : "_form";
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    throw new AgentRunValidationError(
      parsed.error.issues[0]?.message ?? "Run submission is invalid.",
      fieldErrors
    );
  }

  const { agentId, objective, clientSubmissionId } = parsed.data;
  const { client, orchestrator } = getOrchestrator(deps);

  if (clientSubmissionId) {
    const inflightKey = `${ownerId}:${clientSubmissionId}`;
    const existingPromise = inflightStarts.get(inflightKey);
    if (existingPromise) {
      return { created: false, run: await existingPromise };
    }

    const persistedRunId = await findExistingRunByClientSubmission(
      client,
      ownerId,
      agentId,
      clientSubmissionId
    );
    if (persistedRunId) {
      const existing = await buildWorkspaceRunDetail(
        client,
        ownerId,
        persistedRunId
      );
      return { created: false, run: existing };
    }

    const creationPromise = (async () => {
      const run = await orchestrator.startRun({
        ownerId,
        agentId,
        userRequest: objective,
      });

      // Record clientSubmissionId on the initial run_created event metadata for cross-request idempotency.
      const { data: firstEvt } = await client
        .from("run_events")
        .select("id, metadata")
        .eq("run_id", run.id)
        .eq("event_sequence", 1)
        .maybeSingle();

      if (firstEvt && typeof firstEvt.id === "string") {
        const mergedMeta =
          firstEvt.metadata && typeof firstEvt.metadata === "object"
            ? { ...(firstEvt.metadata as Record<string, unknown>), clientSubmissionId }
            : { clientSubmissionId };
        await client
          .from("run_events")
          .update({ metadata: mergedMeta })
          .eq("id", firstEvt.id);
      }

      return buildWorkspaceRunDetail(client, ownerId, run.id);
    })();

    inflightStarts.set(inflightKey, creationPromise);
    try {
      const createdRun = await creationPromise;
      return { created: true, run: createdRun };
    } finally {
      inflightStarts.delete(inflightKey);
    }
  }

  const run = await orchestrator.startRun({
    ownerId,
    agentId,
    userRequest: objective,
  });
  return {
    created: true,
    run: await buildWorkspaceRunDetail(client, ownerId, run.id),
  };
}

export async function advanceWorkspaceRun(
  ownerId: string,
  runId: string,
  deps: RunServiceDeps = {}
): Promise<AdvanceWorkspaceRunResult> {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const { client, orchestrator } = getOrchestrator(deps);
  const existing = await getRunForOwner(client, ownerId, runId);
  if (!existing) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  if (isTerminalRunStatus(existing.status)) {
    throw new DatabaseError(
      "CONFLICT",
      `Run is in terminal status "${existing.status}" and cannot be advanced further.`,
      409
    );
  }
  if (existing.status === "awaiting_input") {
    throw new DatabaseError(
      "CONFLICT",
      "Run is awaiting user clarification before continuing.",
      409
    );
  }
  if (existing.status === "awaiting_approval") {
    throw new DatabaseError(
      "CONFLICT",
      "Run is awaiting human approval for a protected action and cannot advance autonomously.",
      409
    );
  }
  if (existing.status === "paused") {
    throw new DatabaseError(
      "CONFLICT",
      "Run is currently paused. Use the resume control to continue.",
      409
    );
  }

  const result = await orchestrator.advanceRun(runId, { ownerId });
  const detail = await buildWorkspaceRunDetail(client, ownerId, runId);

  let retryAfterMs: number | undefined;
  if (result.outcome === "lease_conflict") {
    retryAfterMs = 1500;
  } else if (result.outcome === "paused") {
    const quotaPause = detail.events.some(
      (e) =>
        e.eventType === "session_quota_exceeded" ||
        e.eventType === "global_capacity_exceeded"
    );
    if (quotaPause) {
      retryAfterMs = 4000;
    }
  }

  return {
    outcome: result.outcome,
    message: result.message,
    ...(retryAfterMs ? { retryAfterMs } : {}),
    run: detail,
  };
}

export async function pauseWorkspaceRun(
  ownerId: string,
  runId: string,
  deps: RunServiceDeps = {}
): Promise<WorkspaceRunDetail> {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const { client, orchestrator } = getOrchestrator(deps);
  const existing = await getRunForOwner(client, ownerId, runId);
  if (!existing) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  if (isTerminalRunStatus(existing.status)) {
    throw new DatabaseError(
      "CONFLICT",
      `Cannot pause run in terminal status "${existing.status}".`,
      409
    );
  }

  await orchestrator.requestPause(runId, ownerId);
  await orchestrator.reconcileStaleCancellationIfLeaseExpired(runId, ownerId);
  return buildWorkspaceRunDetail(client, ownerId, runId);
}

export async function resumeWorkspaceRun(
  ownerId: string,
  runId: string,
  deps: RunServiceDeps = {}
): Promise<AdvanceWorkspaceRunResult> {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const { client, orchestrator } = getOrchestrator(deps);
  const existing = await getRunForOwner(client, ownerId, runId);
  if (!existing) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const result = await orchestrator.resumeRun(runId, { ownerId });
  const detail = await buildWorkspaceRunDetail(client, ownerId, runId);

  return {
    outcome: result.outcome,
    message: result.message,
    run: detail,
  };
}

export async function stopWorkspaceRun(
  ownerId: string,
  runId: string,
  deps: RunServiceDeps = {}
): Promise<WorkspaceRunDetail> {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const { client, orchestrator } = getOrchestrator(deps);
  const existing = await getRunForOwner(client, ownerId, runId);
  if (!existing) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  if (isTerminalRunStatus(existing.status)) {
    throw new DatabaseError(
      "CONFLICT",
      `Run is already finished (${existing.status}).`,
      409
    );
  }

  await orchestrator.requestStop(runId, ownerId);
  await orchestrator.reconcileStaleCancellationIfLeaseExpired(runId, ownerId);
  return buildWorkspaceRunDetail(client, ownerId, runId);
}

export async function submitWorkspaceRunInput(
  ownerId: string,
  runId: string,
  rawPayload: unknown,
  deps: RunServiceDeps = {}
): Promise<WorkspaceRunDetail> {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  assertSafeRunPayloadObject(rawPayload);
  const parsed = submitRunInputSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.length > 0 ? String(issue.path[0]) : "answer";
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    throw new AgentRunValidationError(
      parsed.error.issues[0]?.message ?? "Clarification answer is invalid.",
      fieldErrors
    );
  }

  const { client, orchestrator } = getOrchestrator(deps);
  const existing = await getRunForOwner(client, ownerId, runId);
  if (!existing) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  await orchestrator.submitUserInput(runId, ownerId, parsed.data.answer);
  return buildWorkspaceRunDetail(client, ownerId, runId);
}
