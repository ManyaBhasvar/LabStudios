import "server-only";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseRuntimeHarnessConfig } from "@/core/harness/configuration";
import { parseAgentDefinitionFromRecord } from "@/core/harness/schemas";
import type { RunTaskState } from "@/core/harness/types";
import {
  buildExtendedRunLimits,
  DEFAULT_SESSION_QUOTA_LIMITS,
} from "@/core/resources/limits";
import { parseExtendedUsageCounters } from "@/core/resources/usage-tracker";
import type {
  EvidenceCategory,
  VerificationReport,
} from "@/core/verification/schemas";
import { buildRunApprovalDtos } from "@/lib/approvals/approval-read-model";
import type { WorkspaceApprovalRecordDto } from "@/lib/approvals/schemas";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { getAgentForOwner } from "@/lib/database/agents";
import { listApprovalsForOwner } from "@/lib/database/approvals";
import { listCheckpointsForOwner } from "@/lib/database/checkpoints";
import { DatabaseError } from "@/lib/database/errors";
import { listEvidenceForOwner } from "@/lib/database/evidence";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import { getRunForOwner, listRunsForOwner } from "@/lib/database/runs";
import { countActiveRunsForOwner } from "@/lib/database/usage";
import {
  dedupeAndSortEvents,
  deriveAdaptationHistory,
  deriveContextHealthMetrics,
  deriveIntelligenceSummary,
  derivePlanView,
  deriveRecoverySummary,
  deriveSafetySummary,
  formatRunEventDto,
} from "@/lib/runs/event-formatters";
import type {
  WorkspaceAgentContext,
  WorkspaceArtifactDto,
  WorkspaceEvidenceDto,
  WorkspaceInitialData,
  WorkspaceRunDetail,
  WorkspaceRunSummary,
  WorkspaceVerificationSummary,
} from "@/lib/runs/schemas";
import {
  DEMO_SESSION_COOKIE_NAME,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveConfiguredGeminiModelId } from "@/templates/scholarship-discovery/template";
import type { AgentRecord } from "@/types/agent";
import type { RunRecord } from "@/types/run";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeParseTaskState(raw: unknown): RunTaskState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  return {
    analysis: (rec.analysis as RunTaskState["analysis"]) ?? null,
    plan: (rec.plan as RunTaskState["plan"]) ?? null,
    observations: Array.isArray(rec.observations)
      ? (rec.observations as RunTaskState["observations"])
      : [],
    userInputs: Array.isArray(rec.userInputs)
      ? (rec.userInputs as RunTaskState["userInputs"])
      : [],
    pendingQuestion:
      (rec.pendingQuestion as RunTaskState["pendingQuestion"]) ?? null,
    pendingApproval:
      (rec.pendingApproval as RunTaskState["pendingApproval"]) ?? null,
    generatedArtifactIds: Array.isArray(rec.generatedArtifactIds)
      ? (rec.generatedArtifactIds as string[])
      : [],
    lastCompletionRejectionReason:
      typeof rec.lastCompletionRejectionReason === "string"
        ? rec.lastCompletionRejectionReason
        : null,
    runtimeHarnessConfig: parseRuntimeHarnessConfig(rec.runtimeHarnessConfig),
    stateDigest:
      typeof rec.stateDigest === "string" ? rec.stateDigest : undefined,
    knownEvidenceHashes: Array.isArray(rec.knownEvidenceHashes)
      ? (rec.knownEvidenceHashes as string[])
      : [],
    blockedActions: Array.isArray(rec.blockedActions)
      ? (rec.blockedActions as RunTaskState["blockedActions"])
      : [],
    replanCount: typeof rec.replanCount === "number" ? rec.replanCount : 0,
    pendingReplan:
      (rec.pendingReplan as RunTaskState["pendingReplan"]) ?? null,
    adaptationHistory: Array.isArray(rec.adaptationHistory)
      ? (rec.adaptationHistory as RunTaskState["adaptationHistory"])
      : [],
    contextCompactionCount:
      typeof rec.contextCompactionCount === "number"
        ? rec.contextCompactionCount
        : 0,
    lastActualInputTokens:
      typeof rec.lastActualInputTokens === "number"
        ? rec.lastActualInputTokens
        : null,
    latestVerificationReport:
      (rec.latestVerificationReport as Record<string, unknown> | null) ?? null,
  };
}

function mapVerificationSummary(
  rawReport: Record<string, unknown> | null | undefined
): WorkspaceVerificationSummary | null {
  if (!rawReport || typeof rawReport !== "object") {
    return null;
  }
  const r = rawReport as unknown as VerificationReport;
  if (!r.status || !r.counts) {
    return null;
  }

  return {
    status: r.status,
    checkedAt: typeof r.checkedAt === "string" ? r.checkedAt : "",
    counts: {
      requiredCriteriaEvaluated: r.counts.requiredCriteriaEvaluated ?? 0,
      criteriaSatisfied: r.counts.criteriaSatisfied ?? 0,
      criteriaFailed: r.counts.criteriaFailed ?? 0,
      unverifiedCriteria: r.counts.unverifiedCriteria ?? 0,
      claimsChecked: r.counts.claimsChecked ?? 0,
      unsupportedClaims: r.counts.unsupportedClaims ?? 0,
      sourcesRetrieved: r.counts.sourcesRetrieved ?? 0,
      artifactsValidated: r.counts.artifactsValidated ?? 0,
    },
    criteria: Array.isArray(r.criteria)
      ? r.criteria.map((c) => ({
          criterionId: c.criterionId,
          description: c.description,
          required: Boolean(c.required),
          status: c.status,
          reason: c.reason,
        }))
      : [],
    issues: Array.isArray(r.issues)
      ? r.issues.map((issue) => ({
          severity: issue.severity,
          code: issue.code,
          message: issue.message,
        }))
      : [],
    artifacts: Array.isArray(r.artifacts)
      ? r.artifacts.map((a) => ({
          artifactId: a.artifactId,
          filename: a.filename,
          fileFormat: a.fileFormat,
          status: a.status,
          structuralValid: Boolean(a.structuralValid),
          formulaInjectionSafe: Boolean(a.formulaInjectionSafe),
          rowCount: a.rowCount ?? null,
          issues: Array.isArray(a.issues) ? a.issues : [],
        }))
      : [],
  };
}

export function mapAgentToWorkspaceContext(
  record: AgentRecord
): WorkspaceAgentContext {
  const configuredModelId = resolveConfiguredGeminiModelId();
  const modelId =
    typeof record.model_config?.modelId === "string" &&
    record.model_config.modelId.trim().length > 0
      ? record.model_config.modelId.trim()
      : configuredModelId;
  const outputFormat =
    record.output_format?.type === "markdown" ? "markdown" : "spreadsheet";

  return {
    id: record.id,
    name: record.name,
    description: record.description,
    templateId: record.template_id,
    modelProvider: "gemini",
    modelId,
    outputFormat,
    enabledTools: Array.isArray(record.enabled_tools)
      ? record.enabled_tools.filter(
          (v): v is string => typeof v === "string"
        )
      : [],
    enabledSkills: Array.isArray(record.enabled_skills)
      ? record.enabled_skills.filter(
          (v): v is string => typeof v === "string"
        )
      : [],
    definitionVersion: record.definition_version,
    updatedAt: record.updated_at,
  };
}

export function mapRunToSummary(run: RunRecord): WorkspaceRunSummary {
  return {
    id: run.id,
    agentId: run.agent_id,
    objective: run.user_request,
    status: run.status,
    currentStage: run.current_stage,
    totalSteps: run.total_steps,
    harnessConfigVersion: run.harness_config_version,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
  };
}

function resolvePendingApprovalSummary(
  run: RunRecord,
  taskState: RunTaskState | null,
  approvalDtos: readonly WorkspaceApprovalRecordDto[]
): WorkspaceRunDetail["pendingApproval"] {
  const pendingDto = approvalDtos.find((a) => a.status === "pending");
  if (pendingDto) {
    return {
      approvalId: pendingDto.id,
      toolId: pendingDto.protectedAction,
      targetResource: pendingDto.targetResource,
      targetFileName: pendingDto.targetArtifact?.fileName ?? null,
      targetFileFormat: pendingDto.targetArtifact?.fileFormat ?? null,
      summary:
        taskState?.pendingApproval?.summary ??
        `Requires explicit human approval before executing ${pendingDto.protectedAction}.`,
      requestReason: pendingDto.requestReason,
      consequenceSummary: pendingDto.consequenceSummary,
      status: pendingDto.status,
      executionStatus: pendingDto.executionStatus,
      outcomeSummary: pendingDto.outcomeSummary,
      requiresManualReview: pendingDto.requiresManualReview,
      expiresAt: pendingDto.expiresAt,
      requestedAt: pendingDto.createdAt,
    };
  }
  if (run.status === "awaiting_approval" && taskState?.pendingApproval) {
    const matchedDto = taskState.pendingApproval.approvalId
      ? approvalDtos.find((a) => a.id === taskState.pendingApproval?.approvalId)
      : undefined;
    return {
      approvalId: taskState.pendingApproval.approvalId ?? null,
      toolId: taskState.pendingApproval.toolId,
      targetResource: taskState.pendingApproval.targetResource,
      targetFileName: matchedDto?.targetArtifact?.fileName ?? null,
      targetFileFormat: matchedDto?.targetArtifact?.fileFormat ?? null,
      summary: taskState.pendingApproval.summary,
      requestReason: matchedDto?.requestReason ?? null,
      consequenceSummary: matchedDto?.consequenceSummary ?? null,
      status: matchedDto?.status ?? "pending",
      executionStatus: matchedDto?.executionStatus ?? null,
      outcomeSummary: matchedDto?.outcomeSummary ?? null,
      requiresManualReview: matchedDto?.requiresManualReview ?? false,
      expiresAt: matchedDto?.expiresAt ?? null,
      requestedAt: taskState.pendingApproval.requestedAt,
    };
  }
  return null;
}

export async function buildWorkspaceRunDetail(
  client: SupabaseClient,
  ownerId: string,
  runId: string
): Promise<WorkspaceRunDetail> {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const run = await getRunForOwner(client, ownerId, runId);
  if (!run) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }

  const artifactService = new PrivateArtifactStorageService(client);
  const [
    steps,
    rawEvents,
    checkpoints,
    rawEvidence,
    approvals,
    rawArtifacts,
    activeRunsCount,
  ] = await Promise.all([
    listRunStepsForOwner(client, ownerId, runId),
    listRunEventsForOwner(client, ownerId, runId),
    listCheckpointsForOwner(client, ownerId, runId),
    listEvidenceForOwner(client, ownerId, runId),
    listApprovalsForOwner(client, ownerId, runId),
    artifactService.listArtifactsForRun(ownerId, runId),
    countActiveRunsForOwner(client, ownerId),
  ]);

  const latestCheckpoint =
    checkpoints.length > 0 ? checkpoints[checkpoints.length - 1] : null;
  const taskState = safeParseTaskState(latestCheckpoint?.task_state);
  const snapshotDef = parseAgentDefinitionFromRecord(
    run.agent_definition_snapshot,
    ownerId
  );

  const events = dedupeAndSortEvents(rawEvents.map(formatRunEventDto));
  const usage = parseExtendedUsageCounters(run.usage_counters);
  const extendedLimits = buildExtendedRunLimits(snapshotDef.resourceConfig);

  const parsedRuntimeConfig =
    parseRuntimeHarnessConfig(run.harness_config) ??
    taskState?.runtimeHarnessConfig ??
    null;

  const hasActiveLease = Boolean(
    run.execution_lease_token &&
      run.execution_lease_expires_at &&
      Date.parse(run.execution_lease_expires_at) > Date.now()
  );

  const isPossiblyInterrupted =
    run.status === "running" && !hasActiveLease && !run.cancellation_requested;

  const quotaNotices = events
    .filter((e) =>
      [
        "session_quota_exceeded",
        "global_capacity_exceeded",
        "budget_exceeded",
      ].includes(e.eventType)
    )
    .slice(-3)
    .map((e) => e.message);

  const evidenceDtos: WorkspaceEvidenceDto[] = rawEvidence.map((ev) => {
    const meta = ev.metadata ?? {};
    const ref = ev.source_reference ?? {};
    const category =
      typeof meta.category === "string"
        ? (meta.category as EvidenceCategory)
        : "unknown";
    const sourceTitle =
      typeof ref.title === "string"
        ? ref.title
        : typeof meta.title === "string"
          ? meta.title
          : null;
    return {
      id: ev.id,
      sourceUrl: ev.source_url,
      sourceTitle,
      category,
      verificationStatus: ev.verification_status,
      verificationMethod: ev.verification_method,
      excerpt: ev.excerpt,
      truncated: Boolean(meta.truncated),
      retrievedAt: ev.retrieved_at,
    };
  });

  // Preserve deleted metadata records cleanly so UI reflects unavailable deleted artifacts without storage_reference leakage.
  const artifactDtos: WorkspaceArtifactDto[] = rawArtifacts.map((a) => ({
    id: a.id,
    fileName: a.file_name,
    fileFormat: a.file_format,
    mimeType: a.mime_type,
    fileSize: a.file_size,
    status: a.status,
    createdAt: a.created_at,
  }));

  const approvalDtos = buildRunApprovalDtos({
    approvals,
    artifacts: rawArtifacts,
  });

  const errorMessage =
    run.error_info && typeof run.error_info.message === "string"
      ? run.error_info.message
      : null;

  return {
    id: run.id,
    agentId: run.agent_id,
    agentName: snapshotDef.name,
    agentTemplateId: snapshotDef.templateId ?? null,
    agentDefinitionVersion: snapshotDef.definitionVersion,
    agentOutputFormat: snapshotDef.outputFormat.type,
    enabledTools: [...snapshotDef.enabledTools],
    enabledSkills: [...snapshotDef.enabledSkills],
    objective: run.user_request,
    status: run.status,
    currentStage: run.current_stage,
    cancellationRequested: run.cancellation_requested,
    hasActiveLease,
    isPossiblyInterrupted,
    plan: derivePlanView({
      plan: taskState?.plan ?? null,
      steps,
      events,
      blockedActions: taskState?.blockedActions,
    }),
    runtimeHarnessConfig: parsedRuntimeConfig
      ? {
          version: parsedRuntimeConfig.version,
          strategy: parsedRuntimeConfig.strategy,
          executionStage: parsedRuntimeConfig.executionStage,
          activeTools: [...parsedRuntimeConfig.activeTools],
          activeSkills: [...parsedRuntimeConfig.activeSkills],
          contextPolicy: { ...parsedRuntimeConfig.contextPolicy },
          verificationRequirements: [
            ...parsedRuntimeConfig.verificationRequirements,
          ],
          adaptationPolicy: { ...parsedRuntimeConfig.adaptationPolicy },
        }
      : null,
    contextHealth: deriveContextHealthMetrics(events, taskState),
    adaptationHistory: deriveAdaptationHistory(
      events,
      taskState?.adaptationHistory
    ),
    intelligence: deriveIntelligenceSummary(events, taskState),
    recovery: deriveRecoverySummary(events, checkpoints, usage),
    resources: {
      usage,
      limits: {
        maxSteps: extendedLimits.maxSteps,
        maxSearches: extendedLimits.maxSearches,
        maxWebpageReads: extendedLimits.maxWebpageReads,
        maxToolExecutionMs: extendedLimits.maxToolExecutionMs,
        maxModelCalls: extendedLimits.maxModelCalls,
        maxPhysicalModelAttempts: extendedLimits.maxPhysicalModelAttempts,
        maxPhysicalToolAttempts: extendedLimits.maxPhysicalToolAttempts,
        maxRecoveryOperations: extendedLimits.maxRecoveryOperations,
        maxReplans: extendedLimits.maxReplans,
        maxTotalTokens: extendedLimits.maxTotalTokens,
        maxArtifactBytesPerFile: extendedLimits.maxArtifactBytesPerFile,
        maxTotalArtifactBytes: extendedLimits.maxTotalArtifactBytes,
      },
      sessionActiveRuns: activeRunsCount,
      sessionMaxActiveRuns: DEFAULT_SESSION_QUOTA_LIMITS.maxActiveRunsPerOwner,
      quotaNotices,
    },
    evidence: evidenceDtos,
    verification: mapVerificationSummary(
      run.verification_report ?? taskState?.latestVerificationReport
    ),
    safety: deriveSafetySummary(events),
    artifacts: artifactDtos,
    approvals: approvalDtos,
    pendingQuestion: taskState?.pendingQuestion
      ? {
          question: taskState.pendingQuestion.question,
          requestedAt: taskState.pendingQuestion.requestedAt,
          stepSequence: taskState.pendingQuestion.stepSequence,
        }
      : null,
    pendingApproval: resolvePendingApprovalSummary(run, taskState, approvalDtos),
    errorSummary: errorMessage,
    lastCompletionRejectionReason:
      taskState?.lastCompletionRejectionReason ?? null,
    events,
    createdAt: run.created_at,
    startedAt: run.started_at,
    completedAt: run.completed_at,
    updatedAt: run.updated_at,
  };
}

export async function listRunEventsIncrementalForOwner(
  client: SupabaseClient,
  ownerId: string,
  runId: string,
  afterSequence?: number
) {
  if (!UUID_REGEX.test(runId)) {
    throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
  }
  const all = await listRunEventsForOwner(client, ownerId, runId);
  const mapped = dedupeAndSortEvents(all.map(formatRunEventDto));
  if (typeof afterSequence === "number" && Number.isFinite(afterSequence)) {
    return mapped.filter((e) => e.sequence > afterSequence);
  }
  return mapped;
}

export type WorkspacePageLoadResult =
  | { status: "ready"; data: WorkspaceInitialData }
  | { status: "uninitialized" | "not_found" | "error"; message: string };

export async function loadWorkspacePageForSession(
  agentId: string,
  selectedRunId?: string
): Promise<WorkspacePageLoadResult> {
  if (!UUID_REGEX.test(agentId)) {
    return {
      status: "not_found",
      message: "Agent identifier is invalid or does not exist.",
    };
  }

  try {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value;
    const verification = await verifySignedDemoSession(rawToken);
    if (!verification.valid) {
      return {
        status: "uninitialized",
        message: "Initialize your demo workspace before opening Agent Workspace.",
      };
    }

    const client = createServerSupabaseClient();
    const ownerId = verification.session.ownerId;
    const agent = await getAgentForOwner(client, ownerId, agentId);
    if (!agent) {
      return {
        status: "not_found",
        message: "Agent was not found in your current demo workspace.",
      };
    }

    const allOwnerRuns = await listRunsForOwner(client, ownerId);
    const agentRuns = allOwnerRuns.filter((r) => r.agent_id === agent.id);
    const runSummaries = agentRuns.slice(0, 25).map(mapRunToSummary);

    let selectedRun: WorkspaceRunDetail | null = null;
    if (selectedRunId && UUID_REGEX.test(selectedRunId)) {
      const ownsSelectedForAgent = agentRuns.some(
        (r) => r.id === selectedRunId
      );
      if (ownsSelectedForAgent) {
        selectedRun = await buildWorkspaceRunDetail(
          client,
          ownerId,
          selectedRunId
        );
      }
    }

    return {
      status: "ready",
      data: {
        agent: mapAgentToWorkspaceContext(agent),
        runs: runSummaries,
        selectedRun,
      },
    };
  } catch {
    return {
      status: "error",
      message: "Unable to load Agent Workspace from the database right now.",
    };
  }
}
