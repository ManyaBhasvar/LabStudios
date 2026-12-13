import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HumanApprovalEngine } from "@/core/approvals/engine";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import type { PendingRunEvent } from "@/core/telemetry/events";
import {
  buildApprovalGrantedEvent,
  buildApprovalRejectedEvent,
  buildProtectedActionEvent,
} from "@/core/telemetry/safety-events";
import { buildRunApprovalDtos } from "@/lib/approvals/approval-read-model";
import {
  approvalDecisionSubmissionSchema,
  findUnexpectedPrivilegedApprovalFields,
  type ApprovalDecisionResponseDto,
  type WorkspaceApprovalRecordDto,
} from "@/lib/approvals/schemas";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import {
  getApprovalForOwner,
  listApprovalsForOwner,
} from "@/lib/database/approvals";
import { DatabaseError } from "@/lib/database/errors";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { appendRunEventForOwner, getRunForOwner } from "@/lib/database/runs";
import { AgentRunValidationError } from "@/lib/runs/api-helpers";
import { buildWorkspaceRunDetail } from "@/lib/runs/run-read-model";
import type { WorkspaceRunDetail } from "@/lib/runs/schemas";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ApprovalServiceDeps {
  supabaseClient?: SupabaseClient;
  artifactStorage?: PrivateArtifactStorageService;
  orchestrator?: CoreAgentOrchestrator;
}

function getApprovalDeps(deps: ApprovalServiceDeps = {}) {
  const client = deps.supabaseClient ?? createServerSupabaseClient();
  const artifactStorage =
    deps.artifactStorage ?? new PrivateArtifactStorageService(client);
  const orchestrator =
    deps.orchestrator ??
    new CoreAgentOrchestrator({
      supabaseClient: client,
      artifactStorage,
    });
  return { client, artifactStorage, orchestrator };
}

async function appendMissingAuditEvents(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  approvalId: string,
  eventsToAppend: readonly PendingRunEvent[]
): Promise<void> {
  if (eventsToAppend.length === 0) return;

  const existing = await listRunEventsForOwner(client, ownerId, runId);
  let maxSeq = existing.reduce(
    (max, evt) => (evt.event_sequence > max ? evt.event_sequence : max),
    0
  );

  for (const evt of eventsToAppend) {
    const alreadyLogged = existing.some((row) => {
      const meta = row.metadata as Record<string, unknown> | null;
      return row.event_type === evt.event_type && meta?.approvalId === approvalId;
    });
    if (alreadyLogged) continue;

    maxSeq += 1;
    await appendRunEventForOwner(client, ownerId, {
      run_id: runId,
      event_sequence: maxSeq,
      event_type: evt.event_type,
      message: evt.message,
      metadata: evt.metadata,
    });
  }
}

export async function listRunApprovalsForOwner(
  ownerId: string,
  runId: string,
  deps: ApprovalServiceDeps = {}
): Promise<WorkspaceApprovalRecordDto[]> {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const { client, artifactStorage } = getApprovalDeps(deps);
  const run = await getRunForOwner(client, ownerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  // Expire any stale pending approvals deterministically without auto-approving.
  const engine = new HumanApprovalEngine();
  const resumeState = await engine.checkPendingApprovalsOnResume({
    client,
    ownerId,
    runId,
  });

  if (resumeState.events.length > 0) {
    const existing = await listRunEventsForOwner(client, ownerId, runId);
    let maxSeq = existing.reduce(
      (max, evt) => (evt.event_sequence > max ? evt.event_sequence : max),
      0
    );
    for (const evt of resumeState.events) {
      maxSeq += 1;
      await appendRunEventForOwner(client, ownerId, {
        run_id: runId,
        event_sequence: maxSeq,
        event_type: evt.event_type,
        message: evt.message,
        metadata: evt.metadata,
      });
    }
  }

  const [approvals, artifacts] = await Promise.all([
    listApprovalsForOwner(client, ownerId, runId),
    artifactStorage.listArtifactsForRun(ownerId, runId),
  ]);

  return buildRunApprovalDtos({ approvals, artifacts });
}

export async function resolveRunApprovalForOwner(params: {
  ownerId: string;
  runId: string;
  approvalId: string;
  rawPayload: unknown;
  httpRequest?: Request;
  signedSessionToken?: string;
  deps?: ApprovalServiceDeps;
}): Promise<ApprovalDecisionResponseDto & { run: WorkspaceRunDetail }> {
  const {
    ownerId,
    runId,
    approvalId,
    rawPayload,
    httpRequest,
    signedSessionToken,
    deps = {},
  } = params;

  if (!UUID_REGEX.test(runId) || !UUID_REGEX.test(approvalId)) {
    throw new DatabaseError("NOT_FOUND", "Approval request was not found.", 404);
  }

  if (
    typeof rawPayload !== "object" ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    throw new AgentRunValidationError(
      "Approval decision body must be a JSON object."
    );
  }

  const privilegedFields = findUnexpectedPrivilegedApprovalFields(rawPayload);
  if (privilegedFields.length > 0) {
    throw new AgentRunValidationError(
      `Approval requests cannot specify server-controlled fields (${privilegedFields.join(", ")}).`,
      { decision: [`Rejected forbidden field(s): ${privilegedFields.join(", ")}`] }
    );
  }

  const parsed = approvalDecisionSubmissionSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.length > 0 ? String(issue.path[0]) : "decision";
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    throw new AgentRunValidationError(
      parsed.error.issues[0]?.message ?? "Invalid approval decision payload.",
      fieldErrors
    );
  }

  const { client, artifactStorage, orchestrator } = getApprovalDeps(deps);
  const run = await getRunForOwner(client, ownerId, runId);
  if (!run) {
    throw new DatabaseError(
      "NOT_FOUND",
      "Approval request was not found in this run.",
      404
    );
  }

  let approval = null;
  try {
    approval = await getApprovalForOwner(client, ownerId, approvalId);
  } catch (err) {
    if (err instanceof DatabaseError && err.code === "FORBIDDEN_OWNERSHIP") {
      throw new DatabaseError(
        "NOT_FOUND",
        "Approval request was not found in this run.",
        404
      );
    }
    throw err;
  }

  if (!approval || approval.run_id !== run.id) {
    throw new DatabaseError(
      "NOT_FOUND",
      "Approval request was not found in this run.",
      404
    );
  }

  // Reject already-decided, consumed, or expired approvals deterministically before re-executing.
  if (approval.status === "consumed" || approval.consumed_at !== null) {
    throw new DatabaseError(
      "CONFLICT",
      "Approval has already been consumed and cannot be replayed.",
      409
    );
  }
  if (approval.status === "rejected") {
    throw new DatabaseError(
      "CONFLICT",
      "Approval request was already rejected and cannot be altered.",
      409
    );
  }
  if (approval.status === "expired") {
    throw new DatabaseError(
      "CONFLICT",
      "Approval request has already expired and cannot execute.",
      409
    );
  }
  if (approval.status === "approved") {
    throw new DatabaseError(
      "CONFLICT",
      "Approval decision was already recorded.",
      409
    );
  }

  if (Date.parse(approval.expires_at) <= Date.now()) {
    const engine = new HumanApprovalEngine();
    const expiredRes = await engine.checkPendingApprovalsOnResume({
      client,
      ownerId,
      runId,
    });
    await appendMissingAuditEvents(
      client,
      ownerId,
      runId,
      approval.id,
      expiredRes.events
    );
    throw new DatabaseError(
      "CONFLICT",
      "Approval request expired before confirmation; target artifact was preserved.",
      409
    );
  }

  const resolution = await orchestrator.resolveApproval({
    ownerId,
    approvalId: approval.id,
    decision: parsed.data.decision,
    expectedActionHash: approval.action_hash,
    reason: parsed.data.reason,
    executeImmediately: true,
    httpRequest,
    signedSessionToken,
  });

  const auditEvents: PendingRunEvent[] = [];
  if (parsed.data.decision === "rejected") {
    auditEvents.push(
      buildApprovalRejectedEvent({
        approvalId: approval.id,
        protectedAction: approval.protected_action,
        targetResource: approval.target_resource,
        reason: parsed.data.reason,
      })
    );
  } else {
    auditEvents.push(
      buildApprovalGrantedEvent({
        approvalId: approval.id,
        protectedAction: approval.protected_action,
        targetResource: approval.target_resource,
        actionHash: approval.action_hash,
      })
    );

    if (resolution.executionResult) {
      auditEvents.push(
        buildProtectedActionEvent({
          phase:
            resolution.executionResult.outcome === "succeeded"
              ? "completed"
              : "failed",
          approvalId: approval.id,
          operationId: resolution.executionResult.operationId,
          protectedAction: approval.protected_action,
          targetResource: approval.target_resource,
          details: resolution.executionResult.message,
        })
      );
    }
  }

  await appendMissingAuditEvents(
    client,
    ownerId,
    runId,
    approval.id,
    auditEvents
  );

  // Never allow autonomous loop continuation if destructive execution ended failed or outcome_unknown.
  const execOutcome: ApprovalDecisionResponseDto["executionOutcome"] =
    parsed.data.decision === "rejected"
      ? "rejected"
      : resolution.executionResult?.outcome ?? "outcome_unknown";

  const requiresManualReview =
    execOutcome === "outcome_unknown" || execOutcome === "failed";

  if (requiresManualReview && resolution.run.status === "running") {
    await orchestrator.requestPause(runId, ownerId);
  }

  const [detail, artifacts] = await Promise.all([
    buildWorkspaceRunDetail(client, ownerId, runId),
    artifactStorage.listArtifactsForRun(ownerId, runId),
  ]);

  const [approvalDto] = buildRunApprovalDtos({
    approvals: [resolution.approval],
    artifacts,
  });

  const message =
    parsed.data.decision === "rejected"
      ? "Approval rejected — target artifact preserved."
      : execOutcome === "succeeded"
        ? "Approved deletion completed — artifact removed and unavailable for download."
        : execOutcome === "failed"
          ? "Approved deletion failed — manual review required before continuing."
          : "Action outcome uncertain — run paused safely for manual verification.";

  return {
    approval: approvalDto,
    executionOutcome: execOutcome,
    requiresManualReview,
    shouldContinueRun: !requiresManualReview && detail.status === "running",
    message,
    run: detail,
  };
}
