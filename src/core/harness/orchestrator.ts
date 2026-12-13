import "server-only";
import { computeCompletionProgressFingerprint } from "@/core/verification/completion-progress";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { getAgentForOwner } from "@/lib/database/agents";
import { resumeRunFromApprovalForOwner } from "@/lib/database/approvals";
import { getLatestCheckpointForOwner } from "@/lib/database/checkpoints";
import { DatabaseError } from "@/lib/database/errors";
import { listEvidenceForOwner } from "@/lib/database/evidence";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import {
  acquireRunLeaseForOwner,
  appendCheckpointForOwner,
  appendRunEventForOwner,
  clearRunCancellationFlagForOwner,
  commitRunAdvanceForOwner,
  createRunForOwner,
  getRunForOwner,
  releaseRunLeaseForOwner,
  requestRunCancellationForOwner,
  resolveRequestedCancellationTargetForOwner,
} from "@/lib/database/runs";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { HumanApprovalEngine } from "@/core/approvals/engine";
import type { ProtectedActionExecutionResult } from "@/core/approvals/executor";
import { CapabilityEngine } from "@/core/capabilities/capability-engine";
import { AdaptiveContextEngine } from "@/core/context/engine";
import { AdaptationController } from "@/core/harness/adaptation-controller";
import { compileDynamicHarness } from "@/core/harness/compiler";
import {
  type RuntimeHarnessConfig,
  finalizeConfigTransition,
  parseRuntimeHarnessConfig,
} from "@/core/harness/configuration";
import { handleCallToolDecision } from "@/core/harness/decision-handler";
import { buildExecutionContextPrompt } from "@/core/harness/execution-context";
import { generateExecutionPlan } from "@/core/harness/planner";
import {
  parseAgentDefinitionFromRecord,
  startRunInputSchema,
} from "@/core/harness/schemas";
import { isTerminalRunStatus } from "@/core/harness/state-machine";
import type {
  AdvanceResult,
  AgentDefinition,
  AgentOrchestrator,
  BudgetLimits,
  AuthorizedExecutionContext,
  ExecutionStage,
  RunTaskState,
  StartRunInput,
  UsageCounters,
} from "@/core/harness/types";
import {
  computeActionFingerprint,
  computeExecutionStateDigest,
} from "@/core/intelligence/action-fingerprint";
import { LoopDetector } from "@/core/intelligence/loop-detector";
import { replanExecution } from "@/core/intelligence/replanner";
import { analyzeTask } from "@/core/intelligence/task-analyzer";
import { AdaptiveRecoveryEngine } from "@/core/recovery/engine";
import {
  COMPACT_SYNTHESIS_MAX_OUTPUT_TOKENS,
  decideTruncationRecovery,
  isOutputTruncationError,
} from "@/core/recovery/output-truncation";
import {
  buildCompactSynthesisRequest,
  buildRecoveredScholarshipWorkbook,
  compactScholarshipSynthesisSchema,
  computeRecoveryWorkbookInvocationId,
  summarizeRecoverableEvidence,
} from "@/core/scholarship/recovery-workbook";
import { enforceAuthoritativeGenericSpreadsheet } from "@/core/verification/generic-spreadsheet-authority";
import { checkBudgetForTool } from "@/core/resources/basic-budget";
import { clampBudgetLimits } from "@/core/resources/basic-budget";
import { ResourceGovernor } from "@/core/resources/governor";
import {
  applyModelResponseUsage,
  createExtendedUsageCounters,
  enforceMonotonicUsage,
  type ExtendedUsageCounters,
  parseExtendedUsageCounters,
} from "@/core/resources/usage-tracker";
import { SafetyKernel } from "@/core/safety/kernel";
import { selectActiveSkills } from "@/core/skills/selector";
import { buildRunEvent, type PendingRunEvent } from "@/core/telemetry/events";
import {
  buildContextBudgetWarningEvent,
  buildContextOptimizedEvent,
  buildHarnessCompiledEvent,
  buildHarnessReconfiguredEvent,
  buildLoopDetectedEvent,
  buildPlanRevisedEvent,
  buildRepeatedActionBlockedEvent,
  buildReplanRequestedEvent,
  buildSkillActivationEvent,
  buildToolsetChangedEvent,
} from "@/core/telemetry/harness-events";
import { buildRunResumedEvent } from "@/core/telemetry/recovery-events";
import {
  buildQuotaExceededEvent,
  buildResourceReservedEvent,
  buildResourceUsageRecordedEvent,
  buildResourceWarningEvent,
} from "@/core/telemetry/resource-events";
import { buildPolicyViolationBlockedEvent } from "@/core/telemetry/safety-events";
import { evaluateCompletionWithVerification } from "@/core/verification/completion-verifier";
import {
  evaluateScholarshipWorkbookProposal,
  normalizeScholarshipSpreadsheetArguments,
} from "@/core/scholarship/workbook-builder";
import { parseSavedStudentProfile } from "@/templates/scholarship-discovery/profile-schema";
import {
  generateSpreadsheetInputSchema,
  genericSpreadsheetInputSchema,
} from "@/tools/schemas";
import { buildAuthoritativeTerminalSummary } from "@/core/verification/objective-verifier";
import type { ApprovalRecord } from "@/types/approval";
import { AIGateway, createDefaultAIGateway } from "@/providers/gateway";
import {
  agentDecisionSchema,
  type AgentDecision,
  zodSchemaToProviderJsonSchema,
} from "@/providers/schemas";
import type { AIResponse, AIUsageMetadata } from "@/providers/types";
import { ToolGateway } from "@/tools/gateway";
import { createDefaultToolGateway } from "@/tools/index";
import type { RunRecord, RunStatus, RunStepRecord } from "@/types/run";
import type { EvidenceRecord } from "@/types/evidence";

const MAX_STORED_OBSERVATIONS = 20;

export interface CoreAgentOrchestratorDeps {
  supabaseClient?: SupabaseClient;
  aiGateway?: AIGateway;
  toolGateway?: ToolGateway;
  artifactStorage?: PrivateArtifactStorageService;
  executionMode?: "dynamic" | "basic";
  resourceGovernor?: ResourceGovernor;
}

function createInitialTaskState(): RunTaskState {
  return {
    analysis: null,
    plan: null,
    observations: [],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: [],
    lastCompletionRejectionReason: null,
    runtimeHarnessConfig: null,
    knownEvidenceHashes: [],
    blockedActions: [],
    consecutiveNoProgressSteps: 0,
    consecutiveCompletionRejections: 0,
    contextCompactionCount: 0,
    truncationRecoveryAttempts: 0,
    lastActualInputTokens: null,
    replanCount: 0,
    pendingReplan: null,
    adaptationHistory: [],
    rejectedApprovalHashes: [],
    latestVerificationReport: null,
    lastCompletionRejectionState: null,
  };
}

function parseTaskState(raw: unknown): RunTaskState {
  const base = createInitialTaskState();
  if (typeof raw !== "object" || raw === null) {
    return base;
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
    stateDigest: typeof rec.stateDigest === "string" ? rec.stateDigest : undefined,
    knownEvidenceHashes: Array.isArray(rec.knownEvidenceHashes)
      ? (rec.knownEvidenceHashes as string[])
      : [],
    blockedActions: Array.isArray(rec.blockedActions)
      ? (rec.blockedActions as RunTaskState["blockedActions"])
      : [],
    consecutiveNoProgressSteps:
      typeof rec.consecutiveNoProgressSteps === "number"
        ? rec.consecutiveNoProgressSteps
        : 0,
    consecutiveCompletionRejections:
      typeof rec.consecutiveCompletionRejections === "number"
        ? rec.consecutiveCompletionRejections
        : 0,
    contextCompactionCount:
      typeof rec.contextCompactionCount === "number"
        ? rec.contextCompactionCount
        : 0,
    truncationRecoveryAttempts:
      typeof rec.truncationRecoveryAttempts === "number"
        ? rec.truncationRecoveryAttempts
        : 0,
    lastActualInputTokens:
      typeof rec.lastActualInputTokens === "number"
        ? rec.lastActualInputTokens
        : null,
    replanCount: typeof rec.replanCount === "number" ? rec.replanCount : 0,
    pendingReplan:
      (rec.pendingReplan as RunTaskState["pendingReplan"]) ?? null,
    adaptationHistory: Array.isArray(rec.adaptationHistory)
      ? (rec.adaptationHistory as RunTaskState["adaptationHistory"])
      : [],
    rejectedApprovalHashes: Array.isArray(rec.rejectedApprovalHashes)
      ? (rec.rejectedApprovalHashes as string[])
      : [],
    latestVerificationReport:
      (rec.latestVerificationReport as Record<string, unknown> | null) ?? null,
    lastCompletionRejectionState:
      typeof rec.lastCompletionRejectionState === "object" &&
      rec.lastCompletionRejectionState !== null &&
      typeof (rec.lastCompletionRejectionState as Record<string, unknown>).fingerprint === "string"
        ? {
            fingerprint: String(
              (rec.lastCompletionRejectionState as Record<string, unknown>).fingerprint
            ),
            consecutiveUnchangedCount:
              typeof (rec.lastCompletionRejectionState as Record<string, unknown>)
                .consecutiveUnchangedCount === "number"
                ? ((rec.lastCompletionRejectionState as Record<string, unknown>)
                    .consecutiveUnchangedCount as number)
                : 1,
            replanAttemptedForFingerprint: Boolean(
              (rec.lastCompletionRejectionState as Record<string, unknown>)
                .replanAttemptedForFingerprint
            ),
          }
        : null,
  };
}

function buildConfigCommitFields(
  activeConfig: RuntimeHarnessConfig | null,
  fallbackHarnessConfig: Record<string, unknown>
): {
  checkpointHarnessConfig: Record<string, unknown>;
  harnessConfig: Record<string, unknown> | null;
  harnessConfigVersion: number | null;
} {
  if (!activeConfig) {
    return {
      checkpointHarnessConfig: fallbackHarnessConfig,
      harnessConfig: null,
      harnessConfigVersion: null,
    };
  }
  const asRecord = activeConfig as unknown as Record<string, unknown>;
  return {
    checkpointHarnessConfig: asRecord,
    harnessConfig: asRecord,
    harnessConfigVersion: activeConfig.version,
  };
}

function addModelUsage(
  usage: UsageCounters,
  modelUsage: AIUsageMetadata | null,
  attemptCount: number
): ExtendedUsageCounters {
  return applyModelResponseUsage(usage, modelUsage, attemptCount);
}

export class CoreAgentOrchestrator implements AgentOrchestrator {
  private readonly client: SupabaseClient;
  private readonly aiGateway: AIGateway;
  private readonly toolGateway: ToolGateway;
  private readonly artifactStorage: PrivateArtifactStorageService;
  private readonly executionMode: "dynamic" | "basic";
  private readonly contextEngine = new AdaptiveContextEngine();
  private readonly adaptationController = new AdaptationController();
  private readonly capabilityEngine = new CapabilityEngine();
  private readonly loopDetector = new LoopDetector();
  private readonly recoveryEngine = new AdaptiveRecoveryEngine();
  private readonly resourceGovernor: ResourceGovernor;
  private readonly safetyKernel = new SafetyKernel();
  private readonly approvalEngine = new HumanApprovalEngine();

  constructor(deps: CoreAgentOrchestratorDeps = {}) {
    this.client = deps.supabaseClient ?? createServerSupabaseClient();
    this.aiGateway = deps.aiGateway ?? createDefaultAIGateway();
    this.toolGateway = deps.toolGateway ?? createDefaultToolGateway();
    this.artifactStorage =
      deps.artifactStorage ?? new PrivateArtifactStorageService(this.client);
    this.executionMode = deps.executionMode ?? "dynamic";
    this.resourceGovernor = deps.resourceGovernor ?? new ResourceGovernor();
  }

  async startRun(input: StartRunInput): Promise<RunRecord> {
    const parsedInput = startRunInputSchema.parse(input);

    const startQuota = await this.resourceGovernor.checkRunStartAllowed({
      client: this.client,
      ownerId: parsedInput.ownerId,
    });
    if (!startQuota.allowed) {
      throw new DatabaseError(
        "CONSTRAINT_VIOLATION",
        startQuota.reason ?? "Workspace run creation quota exceeded.",
        429
      );
    }

    const agent = await getAgentForOwner(
      this.client,
      parsedInput.ownerId,
      parsedInput.agentId
    );

    if (!agent) {
      throw new DatabaseError(
        "NOT_FOUND",
        "Authorized agent definition was not found in this workspace.",
        404
      );
    }

    const definition: AgentDefinition = parseAgentDefinitionFromRecord(
      agent,
      parsedInput.ownerId
    );

    // Verify all requested enabled tools are registered in ToolRegistry.
    const registry = this.toolGateway.getRegistry();
    for (const toolId of definition.enabledTools) {
      if (!registry.has(toolId)) {
        throw new DatabaseError(
          "CONSTRAINT_VIOLATION",
          `Agent references unregistered tool "${toolId}".`,
          400
        );
      }
    }

    const limits = clampBudgetLimits(definition.resourceConfig);
    const initialUsage = createExtendedUsageCounters();
    const initialTaskState = createInitialTaskState();

    const compiledConfig =
      this.executionMode === "dynamic"
        ? compileDynamicHarness({
            definition,
            userRequest: parsedInput.userRequest,
            taskState: initialTaskState,
            registry,
            limits,
          })
        : null;

    if (compiledConfig) {
      initialTaskState.runtimeHarnessConfig = compiledConfig;
    }

    const run = await createRunForOwner(this.client, parsedInput.ownerId, {
      agent_id: agent.id,
      user_request: parsedInput.userRequest,
      harness_config: compiledConfig
        ? (compiledConfig as unknown as Record<string, unknown>)
        : {
            version: 1,
            executionMode: "automatic",
            outputFormat: definition.outputFormat.type,
          },
      harness_config_version: compiledConfig ? compiledConfig.version : 1,
      execution_budgets: limits as unknown as Record<string, unknown>,
    });

    await appendRunEventForOwner(this.client, parsedInput.ownerId, {
      run_id: run.id,
      event_sequence: 1,
      event_type: "run_created",
      message: `Run created for agent "${definition.name}".`,
      metadata: {
        agentId: definition.id,
        definitionVersion: definition.definitionVersion,
        outputFormat: definition.outputFormat.type,
      },
    });

    if (compiledConfig) {
      const compiledEvt = buildHarnessCompiledEvent(compiledConfig);
      await appendRunEventForOwner(this.client, parsedInput.ownerId, {
        run_id: run.id,
        event_sequence: 2,
        event_type: compiledEvt.event_type,
        message: compiledEvt.message,
        metadata: compiledEvt.metadata,
      });
    }

    await appendCheckpointForOwner(this.client, parsedInput.ownerId, {
      run_id: run.id,
      checkpoint_sequence: 1,
      completed_step_index: 0,
      execution_state: "pending",
      harness_config: run.harness_config,
      task_state: initialTaskState as unknown as Record<string, unknown>,
    });

    return {
      ...run,
      usage_counters: initialUsage as unknown as Record<string, unknown>,
    };
  }

  async getRun(runId: string, ownerId: string): Promise<RunRecord> {
    const run = await getRunForOwner(this.client, ownerId, runId);
    if (!run) {
      throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
    }
    return run;
  }

  async requestStop(runId: string, ownerId: string): Promise<RunRecord> {
    return requestRunCancellationForOwner(this.client, ownerId, runId, "stopped");
  }

  async requestPause(runId: string, ownerId: string): Promise<RunRecord> {
    return requestRunCancellationForOwner(this.client, ownerId, runId, "paused");
  }

  async resumeRun(
    runId: string,
    context: AuthorizedExecutionContext
  ): Promise<AdvanceResult> {
    const existing = await this.getRun(runId, context.ownerId);
    if (isTerminalRunStatus(existing.status)) {
      throw new DatabaseError(
        "CONSTRAINT_VIOLATION",
        `Run is in terminal status "${existing.status}" and cannot be resumed. Start a new run instead.`,
        409
      );
    }
    if (existing.status === "awaiting_input") {
      throw new DatabaseError(
        "CONSTRAINT_VIOLATION",
        "Run is awaiting user input via submitUserInput before resuming.",
        409
      );
    }
    if (existing.status === "awaiting_approval") {
      throw new DatabaseError(
        "CONSTRAINT_VIOLATION",
        "Run requires explicit approval resolution before resuming.",
        409
      );
    }
    if (existing.status === "paused" && existing.cancellation_requested) {
      await clearRunCancellationFlagForOwner(this.client, context.ownerId, runId);
    } else if (existing.status === "running" && existing.cancellation_requested) {
      await this.reconcileStaleCancellationIfLeaseExpired(runId, context.ownerId);
      await clearRunCancellationFlagForOwner(this.client, context.ownerId, runId);
    }
    return this.advanceRun(runId, context);
  }

  /**
   * Reconciles a run left with status="running" and cancellation_requested=true
   * after an execution lease expired without committing (e.g., request timeout).
   * Preserves all committed operations and marks interrupted journal operations
   * conservatively as outcome_unknown without fabricating external results.
   */
  async reconcileStaleCancellationIfLeaseExpired(
    runId: string,
    ownerId: string
  ): Promise<RunRecord | null> {
    const existing = await getRunForOwner(this.client, ownerId, runId);
    if (!existing) {
      return null;
    }
    const hasActiveLease = Boolean(
      existing.execution_lease_token &&
        existing.execution_lease_expires_at &&
        Date.parse(existing.execution_lease_expires_at) > Date.now()
    );
    if (
      existing.status !== "running" ||
      !existing.cancellation_requested ||
      hasActiveLease
    ) {
      return existing;
    }

    const leaseToken = crypto.randomUUID();
    const lease = await acquireRunLeaseForOwner(
      this.client,
      ownerId,
      runId,
      leaseToken,
      30
    );
    if (!lease.acquired || !lease.run) {
      return lease.run ?? existing;
    }

    let committed = false;
    try {
      const initialUsage = parseExtendedUsageCounters(lease.run.usage_counters);
      const definition = parseAgentDefinitionFromRecord(
        lease.run.agent_definition_snapshot,
        ownerId
      );
      const limits = clampBudgetLimits(definition.resourceConfig);

      const reconcileReport = await this.recoveryEngine.prepareAndReconcile({
        client: this.client,
        artifactStorage: this.artifactStorage,
        run: lease.run,
        ownerId,
        recoveredExpiredLease: lease.recoveredExpiredLease,
        parseTaskStateFn: parseTaskState,
        usage: initialUsage,
        definition,
        limits,
      });

      const target = await resolveRequestedCancellationTargetForOwner(
        this.client,
        ownerId,
        runId,
        "stopped"
      );

      const events: PendingRunEvent[] = [
        ...reconcileReport.events,
        buildRunEvent(
          target === "paused" ? "run_paused" : "run_stopped",
          target === "paused"
            ? "Settled pending pause request after expired execution lease."
            : "Settled pending stop request after expired execution lease."
        ),
        buildRunEvent("checkpoint_saved", "Saved checkpoint after settling pending cancellation."),
      ];

      const usage = enforceMonotonicUsage(initialUsage, reconcileReport.usage);
      const commitRes = await commitRunAdvanceForOwner(this.client, {
        runId,
        ownerId,
        leaseToken,
        nextStatus: target,
        nextStage: target === "paused" ? "evaluating" : "finalizing",
        usageCounters: usage as unknown as Record<string, unknown>,
        totalSteps: usage.stepsExecuted,
        totalTokens: usage.totalTokens,
        totalToolCalls: usage.logicalToolCalls,
        markCompleted: target === "stopped",
        events,
        checkpoint: {
          completed_step_index: usage.stepsExecuted,
          harness_config: lease.run.harness_config,
          task_state: reconcileReport.taskState as unknown as Record<string, unknown>,
        },
      });
      committed = true;
      const cleared = await clearRunCancellationFlagForOwner(
        this.client,
        ownerId,
        runId
      );
      return cleared ?? { ...commitRes.run, cancellation_requested: false };
    } finally {
      if (!committed) {
        await releaseRunLeaseForOwner(this.client, ownerId, runId, leaseToken).catch(
          () => {}
        );
      }
    }
  }

  private async settlePostCommitCancellationRace(params: {
    ownerId: string;
    runId: string;
    committedRun: RunRecord;
  }): Promise<{ settled: boolean; target?: "paused" | "stopped"; run: RunRecord }> {
    const { ownerId, runId, committedRun } = params;
    if (!committedRun.cancellation_requested || committedRun.status !== "running") {
      return { settled: false, run: committedRun };
    }
    const target = await resolveRequestedCancellationTargetForOwner(
      this.client,
      ownerId,
      runId,
      "stopped"
    );
    await requestRunCancellationForOwner(this.client, ownerId, runId, target);
    const cleared = await clearRunCancellationFlagForOwner(this.client, ownerId, runId);
    return {
      settled: true,
      target,
      run: cleared ?? {
        ...committedRun,
        status: target,
        cancellation_requested: false,
      },
    };
  }

  async listRunApprovals(ownerId: string, runId: string): Promise<ApprovalRecord[]> {
    return this.approvalEngine.listRunApprovals(this.client, ownerId, runId);
  }

  async resolveApproval(params: {
    ownerId: string;
    approvalId: string;
    decision: "approved" | "rejected";
    expectedActionHash: string;
    reason?: string;
    executeImmediately?: boolean;
    httpRequest?: Request;
    signedSessionToken?: string;
  }): Promise<{
    approval: ApprovalRecord;
    executionResult?: ProtectedActionExecutionResult;
    run: RunRecord;
  }> {
    const decided = await this.approvalEngine.submitApprovalDecision({
      client: this.client,
      ownerId: params.ownerId,
      approvalId: params.approvalId,
      decision: params.decision,
      expectedActionHash: params.expectedActionHash,
      reason: params.reason,
      httpRequest: params.httpRequest,
      signedSessionToken: params.signedSessionToken,
    });

    let executionResult: ProtectedActionExecutionResult | undefined;
    if (decided.status === "approved" && params.executeImmediately !== false) {
      executionResult = await this.approvalEngine.executeApprovedAction({
        client: this.client,
        artifactStorage: this.artifactStorage,
        ownerId: params.ownerId,
        approvalId: decided.id,
        expectedActionHash: params.expectedActionHash,
        targetArtifactId: decided.target_resource,
      });
    }

    const currentRun = await this.getRun(decided.run_id, params.ownerId);
    const latestCp = await getLatestCheckpointForOwner(
      this.client,
      params.ownerId,
      decided.run_id
    );
    const taskState = parseTaskState(latestCp?.task_state);
    const usage = parseExtendedUsageCounters(currentRun.usage_counters);

    const nextRejected =
      decided.status === "rejected"
        ? Array.from(
            new Set([...(taskState.rejectedApprovalHashes ?? []), decided.action_hash])
          )
        : taskState.rejectedApprovalHashes ?? [];

    const deletedId =
      executionResult?.executed && executionResult.deletedArtifactId
        ? executionResult.deletedArtifactId
        : null;

    const obsSummary =
      decided.status === "rejected"
        ? `User rejected "${decided.protected_action}" on target ${decided.target_resource}; artifact preserved and action blocked from replay.`
        : executionResult?.executed
          ? executionResult.message
          : `Approval granted (${decided.status}) for "${decided.protected_action}".`;

    const nextTaskState: RunTaskState = {
      ...taskState,
      pendingApproval: null,
      rejectedApprovalHashes: nextRejected,
      generatedArtifactIds: deletedId
        ? taskState.generatedArtifactIds.filter((id) => id !== deletedId)
        : taskState.generatedArtifactIds,
      observations: [
        ...taskState.observations,
        {
          stepSequence: usage.stepsExecuted + 1,
          actionName: decided.protected_action,
          status:
            decided.status === "rejected"
              ? ("skipped" as const)
              : executionResult?.executed
                ? ("completed" as const)
                : ("failed" as const),
          summary: obsSummary,
        },
      ].slice(-MAX_STORED_OBSERVATIONS),
    };

    const updatedRun =
      currentRun.status === "awaiting_approval"
        ? await resumeRunFromApprovalForOwner(this.client, {
            runId: decided.run_id,
            ownerId: params.ownerId,
            nextStatus: "running",
            nextStage: "evaluating",
            events: [
              buildRunEvent(
                "checkpoint_saved",
                `Updated run checkpoint after approval decision (${decided.status}).`
              ),
            ],
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: currentRun.harness_config,
              task_state: nextTaskState as unknown as Record<string, unknown>,
            },
          })
        : currentRun;

    return {
      approval: executionResult?.approval ?? decided,
      executionResult,
      run: updatedRun,
    };
  }

  async executeApprovedAction(params: {
    ownerId: string;
    approvalId: string;
    expectedActionHash?: string;
    targetArtifactId?: string;
  }): Promise<ProtectedActionExecutionResult> {
    return this.approvalEngine.executeApprovedAction({
      client: this.client,
      artifactStorage: this.artifactStorage,
      ...params,
    });
  }

  async submitUserInput(
    runId: string,
    ownerId: string,
    answer: string
  ): Promise<RunRecord> {
    const trimmedAnswer = answer.trim();
    if (trimmedAnswer.length === 0 || trimmedAnswer.length > 4000) {
      throw new DatabaseError(
        "CONSTRAINT_VIOLATION",
        "User input answer must be between 1 and 4000 characters.",
        400
      );
    }

    const leaseToken = crypto.randomUUID();
    const lease = await acquireRunLeaseForOwner(
      this.client,
      ownerId,
      runId,
      leaseToken,
      30
    );

    if (!lease.acquired || !lease.run) {
      if (lease.conflictReason === "RUN_NOT_FOUND") {
        throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
      }
      throw new DatabaseError(
        "CONFLICT",
        "Run is currently busy or cannot accept user input.",
        409
      );
    }

    let committed = false;
    try {
      if (lease.run.status !== "awaiting_input") {
        throw new DatabaseError(
          "CONSTRAINT_VIOLATION",
          `Run is in status "${lease.run.status}", not "awaiting_input".`,
          409
        );
      }

      const latestCheckpoint = await getLatestCheckpointForOwner(
        this.client,
        ownerId,
        runId
      );
      const taskState = parseTaskState(latestCheckpoint?.task_state);
      const question = taskState.pendingQuestion?.question ?? "User input";

      const nextTaskState: RunTaskState = {
        ...taskState,
        pendingQuestion: null,
        userInputs: [
          ...taskState.userInputs,
          {
            question,
            answer: trimmedAnswer,
            receivedAt: new Date().toISOString(),
          },
        ],
      };

      const usage = parseExtendedUsageCounters(lease.run.usage_counters);
      const result = await commitRunAdvanceForOwner(this.client, {
        runId,
        ownerId,
        leaseToken,
        nextStatus: "running",
        nextStage: "executing",
        usageCounters: usage as unknown as Record<string, unknown>,
        totalSteps: usage.stepsExecuted,
        totalTokens: usage.totalTokens,
        totalToolCalls: usage.logicalToolCalls,
        events: [
          buildRunEvent("input_received", "User input received.", {
            question,
          }),
          buildRunEvent("checkpoint_saved", "Checkpoint saved after user input."),
        ],
        checkpoint: {
          completed_step_index: usage.stepsExecuted,
          harness_config: lease.run.harness_config,
          task_state: nextTaskState as unknown as Record<string, unknown>,
        },
      });
      committed = true;
      return result.run;
    } finally {
      if (!committed) {
        await releaseRunLeaseForOwner(this.client, ownerId, runId, leaseToken);
      }
    }
  }

  async advanceRun(
    runId: string,
    context: AuthorizedExecutionContext
  ): Promise<AdvanceResult> {
    const leaseToken = crypto.randomUUID();
    const lease = await acquireRunLeaseForOwner(
      this.client,
      context.ownerId,
      runId,
      leaseToken,
      context.leaseTtlSeconds ?? 60
    );

    if (!lease.acquired || !lease.run) {
      if (lease.conflictReason === "RUN_NOT_FOUND") {
        throw new DatabaseError("NOT_FOUND", "Target run was not found.", 404);
      }
      if (lease.conflictReason === "LEASE_ACTIVE" && lease.run) {
        return {
          run: lease.run,
          outcome: "lease_conflict",
          stepId: null,
          message: "Run already has an active execution lease.",
        };
      }
      const existingRun = lease.run!;
      return {
        run: existingRun,
        outcome: isTerminalRunStatus(existingRun.status)
          ? (existingRun.status as AdvanceResult["outcome"])
          : existingRun.status === "awaiting_approval"
            ? "awaiting_approval"
            : "lease_conflict",
        stepId: null,
        message: `Run is in status "${existingRun.status}" and cannot advance.`,
      };
    }

    const run = lease.run;
    let committed = false;
    let latestTaskState = createInitialTaskState();
    let latestConfig: RuntimeHarnessConfig | null = null;
    let usage: ExtendedUsageCounters = parseExtendedUsageCounters(run.usage_counters);
    let activeOperationId: string | null = null;
    let activeOperationLabel = "advance_step";

    const commitQuotaPause = async (params: {
      scope: "run" | "session" | "global";
      metric: string;
      reason: string;
      eventsSoFar: PendingRunEvent[];
      stateSnapshot: RunTaskState;
      cfg: RuntimeHarnessConfig | null;
    }): Promise<AdvanceResult> => {
      const cfgCommit = buildConfigCommitFields(params.cfg, run.harness_config);
      const pauseEvents = [
        ...params.eventsSoFar,
        buildQuotaExceededEvent({
          scope: params.scope,
          metric: params.metric,
          reason: params.reason,
        }),
        buildRunEvent("run_paused", params.reason),
        buildRunEvent("checkpoint_saved", "Saved paused checkpoint after capacity limit."),
      ];
      const pauseRes = await commitRunAdvanceForOwner(this.client, {
        runId,
        ownerId: context.ownerId,
        leaseToken,
        nextStatus: "paused",
        nextStage: "evaluating",
        usageCounters: usage as unknown as Record<string, unknown>,
        totalSteps: usage.stepsExecuted,
        totalTokens: usage.totalTokens,
        totalToolCalls: usage.logicalToolCalls,
        events: pauseEvents,
        harnessConfig: cfgCommit.harnessConfig,
        harnessConfigVersion: cfgCommit.harnessConfigVersion,
        checkpoint: {
          completed_step_index: usage.stepsExecuted,
          harness_config: cfgCommit.checkpointHarnessConfig,
          task_state: params.stateSnapshot as unknown as Record<string, unknown>,
        },
      });
      committed = true;
      return {
        run: pauseRes.run,
        outcome: "paused",
        stepId: null,
        message: params.reason,
      };
    };

    try {
      const definition = parseAgentDefinitionFromRecord(
        run.agent_definition_snapshot,
        context.ownerId
      );
      const limits = clampBudgetLimits(definition.resourceConfig);

      // 0. Validate checkpoint integrity and reconcile any interrupted operations / expired lease
      const reconcileReport = await this.recoveryEngine.prepareAndReconcile({
        client: this.client,
        artifactStorage: this.artifactStorage,
        run,
        ownerId: context.ownerId,
        recoveredExpiredLease: lease.recoveredExpiredLease,
        parseTaskStateFn: parseTaskState,
        usage,
        definition,
        limits,
      });

      usage = enforceMonotonicUsage(usage, reconcileReport.usage);
      const recoveryEvents: PendingRunEvent[] = [...reconcileReport.events];

      if (!reconcileReport.safeToContinue) {
        const failStatus: RunStatus =
          reconcileReport.targetTerminalStatus ?? "failed";
        const cfgCommit = buildConfigCommitFields(null, run.harness_config);
        const failRes = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: failStatus,
          nextStage: failStatus === "awaiting_approval" ? "evaluating" : "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: failStatus === "failed" || failStatus === "partially_completed",
          errorInfo: {
            code: "CHECKPOINT_OR_RECOVERY_HALTED",
            message:
              reconcileReport.failureReason ??
              "Run cannot continue safely after recovery validation.",
          },
          events: [
            ...recoveryEvents,
            buildRunEvent(
              failStatus === "awaiting_approval" ? "approval_required" : "run_failed",
              reconcileReport.failureReason ?? "Recovery halted run safely."
            ),
            buildRunEvent("checkpoint_saved", "Saved recovery halt checkpoint."),
          ],
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: reconcileReport.taskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: failRes.run,
          outcome: failStatus as AdvanceResult["outcome"],
          stepId: null,
          message:
            reconcileReport.failureReason ??
            "Checkpoint recovery blocked unsafe continuation.",
        };
      }

      if (run.status === "paused") {
        recoveryEvents.push(
          buildRunResumedEvent({
            fromStatus: "paused",
            checkpointSequence: reconcileReport.checkpointSequence,
          })
        );
      }

      const taskState = reconcileReport.taskState;
      latestTaskState = taskState;

      const registry = this.toolGateway.getRegistry();
      let activeConfig: RuntimeHarnessConfig | null =
        this.executionMode === "dynamic"
          ? (parseRuntimeHarnessConfig(taskState.runtimeHarnessConfig) ??
            parseRuntimeHarnessConfig(run.harness_config) ??
            compileDynamicHarness({
              definition,
              userRequest: run.user_request,
              taskState,
              registry,
              limits,
            }))
          : null;
      latestConfig = activeConfig;
      let workingTaskState: RunTaskState = {
        ...taskState,
        runtimeHarnessConfig: activeConfig ?? taskState.runtimeHarnessConfig,
      };
      latestTaskState = workingTaskState;

      // 1. Settle immediately if cancellation was requested (outside an already-paused resume) or caller aborted.
      if (
        (run.cancellation_requested && run.status !== "paused") ||
        context.abortSignal?.aborted
      ) {
        const target =
          run.cancellation_requested
            ? await resolveRequestedCancellationTargetForOwner(
                this.client,
                context.ownerId,
                runId,
                "stopped"
              )
            : "stopped";
        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: target,
          nextStage: target === "paused" ? "evaluating" : "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: target === "stopped",
          events: [
            ...recoveryEvents,
            buildRunEvent(
              target === "paused" ? "run_paused" : "run_stopped",
              target === "paused"
                ? "Run paused by user request."
                : "Run stopped due to cancellation."
            ),
            buildRunEvent(
              "checkpoint_saved",
              target === "paused"
                ? "Paused checkpoint saved."
                : "Final stopped checkpoint saved."
            ),
          ],
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: workingTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        const cleared = await clearRunCancellationFlagForOwner(
          this.client,
          context.ownerId,
          runId
        );
        return {
          run: cleared ?? { ...res.run, cancellation_requested: false },
          outcome: target,
          stepId: null,
          message:
            target === "paused"
              ? "Run paused by user request."
              : "Run stopped due to cancellation.",
        };
      }

      // 2. Do not run autonomous decisions while waiting for user input.
      if (run.status === "awaiting_input") {
        await releaseRunLeaseForOwner(
          this.client,
          context.ownerId,
          runId,
          leaseToken
        );
        committed = true;
        return {
          run,
          outcome: "awaiting_input",
          stepId: null,
          message: "Run is awaiting user input via submitUserInput.",
        };
      }

      // 3. Evaluate comprehensive Resource Governor run limits before work.
      const preBudget = this.resourceGovernor.evaluateRunLimits({
        baseLimits: limits,
        usage,
        plannedModelAttempts: 1,
      });
      for (const warn of preBudget.warnings) {
        recoveryEvents.push(buildResourceWarningEvent(warn));
      }
      if (!preBudget.allowed) {
        const hasUsefulWork =
          workingTaskState.generatedArtifactIds.length > 0 ||
          workingTaskState.observations.some((o) => o.status === "completed");
        const terminalStatus: RunStatus = hasUsefulWork
          ? "partially_completed"
          : "failed";
        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: terminalStatus,
          nextStage: "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: true,
          errorInfo: {
            code: "BUDGET_EXCEEDED",
            message: preBudget.reason ?? "Resource budget exceeded.",
            metric: preBudget.exceededMetric,
          },
          events: [
            ...recoveryEvents,
            buildRunEvent(
              "budget_exceeded",
              preBudget.reason ?? "Resource budget exceeded.",
              { metric: preBudget.exceededMetric }
            ),
            buildRunEvent(
              terminalStatus === "partially_completed"
                ? "run_partially_completed"
                : "run_failed",
              `Run ended as ${terminalStatus} after budget limit.`
            ),
            buildRunEvent("checkpoint_saved", "Terminal checkpoint saved."),
          ],
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          verificationReport: workingTaskState.latestVerificationReport ?? undefined,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: workingTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: res.run,
          outcome: terminalStatus,
          stepId: null,
          message: preBudget.reason ?? "Resource budget exceeded.",
        };
      }

      // 4. Automatic Task Analysis + Planning phase when no plan exists yet.
      if (!workingTaskState.plan) {
        const events: PendingRunEvent[] = [
          ...recoveryEvents,
          buildRunEvent("analysis_started", "Analyzing user request and agent capabilities."),
        ];

        const planOpKey = `${runId}-plan-${usage.modelCalls + 1}`;
        activeOperationLabel = "planning";
        const planReservation = await this.resourceGovernor.reserveOperation({
          client: this.client,
          request: {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            stepSequence: usage.stepsExecuted + 1,
            operationKey: planOpKey,
            operationType: "planning",
            reserveModelAttempts: 2,
          },
        });
        if (!planReservation.reserved) {
          return commitQuotaPause({
            scope: planReservation.scope ?? "session",
            metric: planReservation.quotaMetric ?? "model_attempts",
            reason:
              planReservation.reason ??
              "Quota limit reached before planning dispatch.",
            eventsSoFar: events,
            stateSnapshot: workingTaskState,
            cfg: activeConfig,
          });
        }
        activeOperationId = planReservation.operation?.id ?? null;
        events.push(
          buildResourceReservedEvent({
            operationKey: planOpKey,
            operationType: "planning",
            modelAttempts: 2,
            toolAttempts: 0,
            searches: 0,
            webpageReads: 0,
          })
        );

        const tokensBeforePlan = usage.totalTokens;
        const analysisRes = await analyzeTask({
          aiGateway: this.aiGateway,
          definition,
          userRequest: run.user_request,
          abortSignal: context.abortSignal,
        });
        usage = addModelUsage(usage, analysisRes.usage, analysisRes.attemptCount);

        const refreshedBeforePlan = await getRunForOwner(
          this.client,
          context.ownerId,
          runId
        );
        if (
          refreshedBeforePlan?.cancellation_requested ||
          context.abortSignal?.aborted
        ) {
          const target = refreshedBeforePlan?.cancellation_requested
            ? await resolveRequestedCancellationTargetForOwner(
                this.client,
                context.ownerId,
                runId,
                "stopped"
              )
            : "stopped";
          if (activeOperationId) {
            await this.resourceGovernor.reconcileOperation({
              client: this.client,
              operationId: activeOperationId,
              ownerId: context.ownerId,
              status: target === "paused" ? "succeeded" : "failed",
              failureInfo:
                target === "paused" ? null : { code: "CANCELLED_DURING_PLANNING" },
              tokensDelta: usage.totalTokens - tokensBeforePlan,
            });
            activeOperationId = null;
          }
          const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
          const cancelPlanRes = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: target,
            nextStage: target === "paused" ? "evaluating" : "finalizing",
            usageCounters: usage as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            markCompleted: target === "stopped",
            events: [
              ...events,
              buildRunEvent(
                target === "paused" ? "run_paused" : "run_stopped",
                target === "paused"
                  ? "Run paused during task analysis."
                  : "Run stopped during planning."
              ),
            ],
            harnessConfig: cfgCommit.harnessConfig,
            harnessConfigVersion: cfgCommit.harnessConfigVersion,
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: cfgCommit.checkpointHarnessConfig,
              task_state: {
                ...workingTaskState,
                analysis: analysisRes.analysis,
              } as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          const cleared = await clearRunCancellationFlagForOwner(
            this.client,
            context.ownerId,
            runId
          );
          return {
            run: cleared ?? { ...cancelPlanRes.run, cancellation_requested: false },
            outcome: target,
            stepId: null,
            message:
              target === "paused"
                ? "Run paused during task analysis."
                : "Run stopped due to cancellation.",
          };
        }

        const autonomousTools = this.toolGateway
          .getRegistry()
          .getModelToolDescriptions(definition.enabledTools)
          .map((t) => t.name);

        const planRes = await generateExecutionPlan({
          aiGateway: this.aiGateway,
          definition,
          analysis: analysisRes.analysis,
          userRequest: run.user_request,
          availableToolNames: autonomousTools,
          abortSignal: context.abortSignal,
        });
        usage = addModelUsage(usage, planRes.usage, planRes.attemptCount);

        if (activeOperationId) {
          await this.resourceGovernor.reconcileOperation({
            client: this.client,
            operationId: activeOperationId,
            ownerId: context.ownerId,
            status: "succeeded",
            tokensDelta: usage.totalTokens - tokensBeforePlan,
          });
          events.push(
            buildResourceUsageRecordedEvent({
              operationKey: planOpKey,
              modelAttemptsUsed: analysisRes.attemptCount + planRes.attemptCount,
              toolAttemptsUsed: 0,
              totalTokens: usage.totalTokens - tokensBeforePlan,
            })
          );
          activeOperationId = null;
        }

        const plannedState: RunTaskState = {
          ...workingTaskState,
          analysis: analysisRes.analysis,
          plan: planRes.plan,
          runtimeHarnessConfig: activeConfig,
        };

        events.push(
          buildRunEvent(
            "plan_created",
            `Generated execution plan with ${planRes.plan.steps.length} steps.`,
            {
              objective: planRes.plan.objective,
              stepCount: planRes.plan.steps.length,
            }
          ),
          buildRunEvent("checkpoint_saved", "Saved initial execution plan checkpoint.")
        );

        const refreshedPrePlanCommit = await getRunForOwner(
          this.client,
          context.ownerId,
          runId
        );
        const planCancelTarget =
          refreshedPrePlanCommit?.cancellation_requested
            ? await resolveRequestedCancellationTargetForOwner(
                this.client,
                context.ownerId,
                runId,
                "stopped"
              )
            : context.abortSignal?.aborted
              ? "stopped"
              : null;

        if (planCancelTarget) {
          events.push(
            buildRunEvent(
              planCancelTarget === "paused" ? "run_paused" : "run_stopped",
              planCancelTarget === "paused"
                ? "Plan saved and run paused as requested."
                : "Plan saved and run stopped as requested."
            )
          );
        }

        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const plannedCommit = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: planCancelTarget ?? "running",
          nextStage:
            planCancelTarget === "stopped"
              ? "finalizing"
              : planCancelTarget === "paused"
                ? "evaluating"
                : "executing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: planCancelTarget === "stopped",
          events,
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: plannedState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        if (planCancelTarget) {
          const cleared = await clearRunCancellationFlagForOwner(
            this.client,
            context.ownerId,
            runId
          );
          return {
            run: cleared ?? { ...plannedCommit.run, cancellation_requested: false },
            outcome: planCancelTarget,
            stepId: null,
            message:
              planCancelTarget === "paused"
                ? "Plan saved and run paused."
                : "Run stopped after planning.",
          };
        }
        const postPlanRace = await this.settlePostCommitCancellationRace({
          ownerId: context.ownerId,
          runId,
          committedRun: plannedCommit.run,
        });
        if (postPlanRace.settled && postPlanRace.target) {
          return {
            run: postPlanRace.run,
            outcome: postPlanRace.target,
            stepId: null,
            message:
              postPlanRace.target === "paused"
                ? "Plan saved and run paused."
                : "Run stopped after planning.",
          };
        }
        return {
          run: plannedCommit.run,
          outcome: "planned",
          stepId: null,
          message: "Execution plan created.",
        };
      }

      // 4B. Execute pending adaptive replan in its own bounded advance cycle.
      if (
        this.executionMode === "dynamic" &&
        activeConfig &&
        workingTaskState.pendingReplan &&
        workingTaskState.plan
      ) {
        const currentPlan = workingTaskState.plan;
        const pending = workingTaskState.pendingReplan;
        const autonomousToolIds = registry
          .getModelToolDescriptions(definition.enabledTools)
          .map((t) => t.name);

        const replanLimitCheck = this.resourceGovernor.evaluateRunLimits({
          baseLimits: limits,
          usage,
          isReplan: true,
        });
        if (!replanLimitCheck.allowed) {
          const hasUsefulWork =
            workingTaskState.generatedArtifactIds.length > 0 ||
            workingTaskState.observations.some((o) => o.status === "completed");
          const termStatus: RunStatus = hasUsefulWork
            ? "partially_completed"
            : "failed";
          const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
          const replanStop = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: termStatus,
            nextStage: "finalizing",
            usageCounters: usage as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            markCompleted: true,
            errorInfo: {
              code: "BUDGET_EXCEEDED",
              message: replanLimitCheck.reason ?? "Replan limit reached.",
              metric: replanLimitCheck.exceededMetric,
            },
            events: [
              ...recoveryEvents,
              buildQuotaExceededEvent({
                scope: "run",
                metric: replanLimitCheck.exceededMetric ?? "maxReplans",
                reason: replanLimitCheck.reason ?? "Replan limit reached.",
              }),
              buildRunEvent(
                termStatus === "partially_completed"
                  ? "run_partially_completed"
                  : "run_failed",
                replanLimitCheck.reason ?? "Replan limit reached."
              ),
              buildRunEvent("checkpoint_saved", "Terminal checkpoint saved."),
            ],
            harnessConfig: cfgCommit.harnessConfig,
            harnessConfigVersion: cfgCommit.harnessConfigVersion,
            verificationReport: workingTaskState.latestVerificationReport ?? undefined,
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: cfgCommit.checkpointHarnessConfig,
              task_state: workingTaskState as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          return {
            run: replanStop.run,
            outcome: termStatus,
            stepId: null,
            message: replanLimitCheck.reason ?? "Replan limit reached.",
          };
        }

        const replanOpKey = `${runId}-replan-${(workingTaskState.replanCount ?? 0) + 1}`;
        activeOperationLabel = "replanning";
        const replanReservation = await this.resourceGovernor.reserveOperation({
          client: this.client,
          request: {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            stepSequence: usage.stepsExecuted + 1,
            operationKey: replanOpKey,
            operationType: "replanning",
            reserveModelAttempts: 1,
          },
        });
        if (!replanReservation.reserved) {
          return commitQuotaPause({
            scope: replanReservation.scope ?? "session",
            metric: replanReservation.quotaMetric ?? "model_attempts",
            reason:
              replanReservation.reason ?? "Quota reached before replanning.",
            eventsSoFar: recoveryEvents,
            stateSnapshot: workingTaskState,
            cfg: activeConfig,
          });
        }
        activeOperationId = replanReservation.operation?.id ?? null;

        const tokensBeforeReplan = usage.totalTokens;
        const replanRes = await replanExecution({
          aiGateway: this.aiGateway,
          definition,
          userRequest: run.user_request,
          currentPlan,
          taskState: workingTaskState,
          availableToolNames: autonomousToolIds,
          reason: pending.reason,
          blockedActionName: pending.blockedActionName,
          limits,
          usage,
          abortSignal: context.abortSignal,
        });

        if (replanRes.usedModel) {
          usage = addModelUsage(usage, replanRes.usage, replanRes.attemptCount);
        }
        usage = {
          ...usage,
          replansUsed: (usage.replansUsed ?? 0) + 1,
        };

        if (activeOperationId) {
          await this.resourceGovernor.reconcileOperation({
            client: this.client,
            operationId: activeOperationId,
            ownerId: context.ownerId,
            status: "succeeded",
            tokensDelta: usage.totalTokens - tokensBeforeReplan,
          });
          activeOperationId = null;
        }

        const nextReplanState: RunTaskState = {
          ...workingTaskState,
          plan: replanRes.revisedPlan,
          pendingReplan: null,
          replanCount: (workingTaskState.replanCount ?? 0) + 1,
          consecutiveNoProgressSteps: 0,
        };

        const evidenceForReplan = await listEvidenceForOwner(
          this.client,
          context.ownerId,
          runId
        );
        const preAdaptAfterReplan = this.adaptationController.adaptBeforeDecision({
          definition,
          userRequest: run.user_request,
          currentConfig: activeConfig,
          taskState: nextReplanState,
          evidenceRecords: evidenceForReplan,
          registry,
          limits,
          usage,
        });
        activeConfig = preAdaptAfterReplan.config;
        latestConfig = activeConfig;
        const committedReplanState: RunTaskState = {
          ...preAdaptAfterReplan.taskState,
          runtimeHarnessConfig: activeConfig,
        };

        const replanEvents: PendingRunEvent[] = [
          ...recoveryEvents,
          buildPlanRevisedEvent({
            reason: replanRes.summary,
            previousStepCount: currentPlan.steps.length,
            revisedStepCount: replanRes.revisedPlan.steps.length,
            usedModel: replanRes.usedModel,
          }),
          ...preAdaptAfterReplan.events,
          buildRunEvent("checkpoint_saved", "Saved revised execution plan checkpoint."),
        ];

        const refreshedPreReplanCommit = await getRunForOwner(
          this.client,
          context.ownerId,
          runId
        );
        const replanCancelTarget =
          refreshedPreReplanCommit?.cancellation_requested
            ? await resolveRequestedCancellationTargetForOwner(
                this.client,
                context.ownerId,
                runId,
                "stopped"
              )
            : context.abortSignal?.aborted
              ? "stopped"
              : null;

        if (replanCancelTarget) {
          replanEvents.push(
            buildRunEvent(
              replanCancelTarget === "paused" ? "run_paused" : "run_stopped",
              replanCancelTarget === "paused"
                ? "Revised plan saved and run paused as requested."
                : "Revised plan saved and run stopped as requested."
            )
          );
        }

        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const replanCommit = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: replanCancelTarget ?? "running",
          nextStage:
            replanCancelTarget === "stopped"
              ? "finalizing"
              : replanCancelTarget === "paused"
                ? "evaluating"
                : "executing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: replanCancelTarget === "stopped",
          events: replanEvents,
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: committedReplanState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        if (replanCancelTarget) {
          const cleared = await clearRunCancellationFlagForOwner(
            this.client,
            context.ownerId,
            runId
          );
          return {
            run: cleared ?? { ...replanCommit.run, cancellation_requested: false },
            outcome: replanCancelTarget,
            stepId: null,
            message:
              replanCancelTarget === "paused"
                ? "Revised plan saved and run paused."
                : "Run stopped after replanning.",
          };
        }
        const postReplanRace = await this.settlePostCommitCancellationRace({
          ownerId: context.ownerId,
          runId,
          committedRun: replanCommit.run,
        });
        if (postReplanRace.settled && postReplanRace.target) {
          return {
            run: postReplanRace.run,
            outcome: postReplanRace.target,
            stepId: null,
            message:
              postReplanRace.target === "paused"
                ? "Revised plan saved and run paused."
                : "Run stopped after replanning.",
          };
        }
        return {
          run: replanCommit.run,
          outcome: "replanned",
          stepId: null,
          message: replanRes.summary,
        };
      }

      // 5. Execution step: evaluate adaptation triggers, assemble adaptive context, request decision.
      const currentStage: ExecutionStage = "executing";
      const [committedSteps, evidenceRecords, existingArtifacts] = await Promise.all([
        listRunStepsForOwner(this.client, context.ownerId, runId),
        listEvidenceForOwner(this.client, context.ownerId, runId),
        this.artifactStorage.listArtifactsForRun(context.ownerId, runId),
      ]);

      const currentStateDigest = computeExecutionStateDigest({
        taskState: workingTaskState,
        evidenceCount: evidenceRecords.length,
        artifactCount: existingArtifacts.length,
      });
      workingTaskState.stateDigest = currentStateDigest;
      latestTaskState = workingTaskState;

      const events: PendingRunEvent[] = [...recoveryEvents];

      if (this.executionMode === "dynamic" && activeConfig) {
        const adapted = this.adaptationController.adaptBeforeDecision({
          definition,
          userRequest: run.user_request,
          currentConfig: activeConfig,
          taskState: workingTaskState,
          evidenceRecords,
          registry,
          limits,
          usage,
        });
        activeConfig = adapted.config;
        latestConfig = activeConfig;
        workingTaskState = {
          ...adapted.taskState,
          runtimeHarnessConfig: activeConfig,
        };
        latestTaskState = workingTaskState;
        events.push(...adapted.events);
      }

      const exposedToolIds =
        this.executionMode === "dynamic" && activeConfig
          ? activeConfig.activeTools
          : definition.enabledTools;
      const toolDescriptors = registry.listMetadata(exposedToolIds);

      let systemInstruction: string;
      let userPrompt: string;

      if (this.executionMode === "dynamic" && activeConfig) {
        const assembled = this.contextEngine.assembleContext({
          definition,
          userRequest: run.user_request,
          currentStage,
          harnessConfig: activeConfig,
          taskState: workingTaskState,
          limits,
          usage,
          activeToolDescriptors: toolDescriptors,
          evidenceRecords,
          previousCompactionCount: workingTaskState.contextCompactionCount ?? 0,
          lastActualInputTokens: workingTaskState.lastActualInputTokens ?? null,
        });

        workingTaskState.contextCompactionCount =
          assembled.healthMetrics.contextCompactionCount;

        if (assembled.protectedOverflow) {
          events.push(
            buildContextBudgetWarningEvent({
              estimatedTokens: assembled.healthMetrics.estimatedTokensBefore,
              targetTokens: activeConfig.contextPolicy.targetTokens,
              protectedOverflow: true,
              reason: assembled.budgetWarningReason ?? "Protected context exceeds limit.",
            }),
            buildRunEvent(
              "run_failed",
              assembled.budgetWarningReason ?? "Protected context exceeds limit."
            ),
            buildRunEvent("checkpoint_saved", "Saved context overflow failure checkpoint.")
          );
          const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
          const overflowRes = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: "failed",
            nextStage: "finalizing",
            usageCounters: usage as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            markCompleted: true,
            errorInfo: {
              code: "PROTECTED_CONTEXT_OVERFLOW",
              message:
                assembled.budgetWarningReason ??
                "Mandatory protected instructions exceed context ceiling.",
            },
            events,
            harnessConfig: cfgCommit.harnessConfig,
            harnessConfigVersion: cfgCommit.harnessConfigVersion,
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: cfgCommit.checkpointHarnessConfig,
              task_state: workingTaskState as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          return {
            run: overflowRes.run,
            outcome: "failed",
            stepId: null,
            message:
              assembled.budgetWarningReason ??
              "Protected context exceeds hard token limit.",
          };
        }

        if (assembled.optimized) {
          events.push(buildContextOptimizedEvent(assembled.healthMetrics));
        }
        if (assembled.budgetWarningReason) {
          events.push(
            buildContextBudgetWarningEvent({
              estimatedTokens: assembled.healthMetrics.estimatedTokensAfter,
              targetTokens: activeConfig.contextPolicy.targetTokens,
              protectedOverflow: false,
              reason: assembled.budgetWarningReason,
            })
          );
        }

        systemInstruction = assembled.systemInstruction;
        userPrompt = assembled.userPrompt;
      } else {
        const basicPrompt = buildExecutionContextPrompt({
          definition,
          userRequest: run.user_request,
          currentStage,
          taskState: workingTaskState,
          limits,
          usage,
          toolDescriptors,
        });
        systemInstruction = basicPrompt.systemInstruction;
        userPrompt = basicPrompt.userPrompt;
      }

      const decisionOpKey = `${runId}-decision-${usage.modelCalls + 1}`;
      activeOperationLabel = "model_decision";
      const modelReserve = await this.resourceGovernor.reserveOperation({
        client: this.client,
        request: {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          stepSequence: usage.stepsExecuted + 1,
          operationKey: decisionOpKey,
          operationType: "model_decision",
          reserveModelAttempts: 1,
        },
      });
      if (!modelReserve.reserved) {
        return commitQuotaPause({
          scope: modelReserve.scope ?? "session",
          metric: modelReserve.quotaMetric ?? "model_attempts",
          reason:
            modelReserve.reason ??
            "Capacity quota reached before requesting next model decision.",
          eventsSoFar: events,
          stateSnapshot: workingTaskState,
          cfg: activeConfig,
        });
      }
      activeOperationId = modelReserve.operation?.id ?? null;
      events.push(
        buildResourceReservedEvent({
          operationKey: decisionOpKey,
          operationType: "model_decision",
          modelAttempts: 1,
          toolAttempts: 0,
          searches: 0,
          webpageReads: 0,
        }),
        buildRunEvent("model_requested", "Requesting next structured decision.", {
          stage: currentStage,
          stepIndex: usage.stepsExecuted + 1,
          harnessVersion: activeConfig?.version ?? 1,
        })
      );

      const tokensBeforeDecision = usage.totalTokens;
      let decisionResponse: AIResponse<AgentDecision>;
      try {
        decisionResponse = await this.aiGateway.generateStructured<AgentDecision>({
          modelId: definition.modelConfig.modelId,
          systemInstruction,
          input: userPrompt,
          schema: agentDecisionSchema,
          schemaName: "agent_decision",
          temperature: definition.modelConfig.temperature ?? 0.1,
          maxOutputTokens: definition.modelConfig.maxOutputTokens ?? 2048,
          timeoutMs: 45_000,
          abortSignal: context.abortSignal,
          retryPolicy: { maxRetries: 1, retryOnInvalidOutput: true },
        });
      } catch (decisionError) {
        // A truncated structured response is never repaired or executed. Attempt
        // at most one bounded compact synthesis, then a deterministic deliverable.
        const recovered = await this.recoverFromTruncatedSynthesis({
          error: decisionError,
          runId,
          ownerId: context.ownerId,
          definition,
          run,
          limits,
          usage,
          taskState: workingTaskState,
          activeConfig,
          evidence: evidenceRecords,
          committedSteps,
          leaseToken,
          events,
          abortSignal: context.abortSignal,
        });
        if (recovered) {
          return recovered;
        }
        throw decisionError;
      }

      usage = addModelUsage(
        usage,
        decisionResponse.usage,
        decisionResponse.attemptCount
      );
      if (activeOperationId) {
        await this.resourceGovernor.reconcileOperation({
          client: this.client,
          operationId: activeOperationId,
          ownerId: context.ownerId,
          status: "succeeded",
          tokensDelta: usage.totalTokens - tokensBeforeDecision,
        });
        events.push(
          buildResourceUsageRecordedEvent({
            operationKey: decisionOpKey,
            modelAttemptsUsed: decisionResponse.attemptCount,
            toolAttemptsUsed: 0,
            totalTokens: usage.totalTokens - tokensBeforeDecision,
          })
        );
        activeOperationId = null;
      }
      workingTaskState.lastActualInputTokens =
        decisionResponse.usage?.inputTokens ?? workingTaskState.lastActualInputTokens ?? null;
      latestTaskState = workingTaskState;
      const decision = decisionResponse.data;

      events.push(
        buildRunEvent("model_responded", `Model proposed "${decision.type}".`, {
          decisionType: decision.type,
          modelId: decisionResponse.modelId,
          tokens: decisionResponse.usage?.totalTokens ?? null,
        })
      );

      // Re-check cancellation right before dispatching any side effect / tool!
      const refreshedAfterModel = await getRunForOwner(
        this.client,
        context.ownerId,
        runId
      );
      if (
        refreshedAfterModel?.cancellation_requested ||
        context.abortSignal?.aborted
      ) {
        const target = refreshedAfterModel?.cancellation_requested
          ? await resolveRequestedCancellationTargetForOwner(
              this.client,
              context.ownerId,
              runId,
              "stopped"
            )
          : "stopped";
        const cancelCommit = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: target,
          nextStage: target === "paused" ? "evaluating" : "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: target === "stopped",
          events: [
            ...events,
            buildRunEvent(
              target === "paused" ? "run_paused" : "run_stopped",
              target === "paused"
                ? "Run paused before dispatching proposed action."
                : "Run stopped before dispatching proposed action."
            ),
            buildRunEvent(
              "checkpoint_saved",
              target === "paused"
                ? "Paused checkpoint saved prior to tool dispatch."
                : "Stopped checkpoint saved."
            ),
          ],
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: run.harness_config,
            task_state: workingTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        const cleared = await clearRunCancellationFlagForOwner(
          this.client,
          context.ownerId,
          runId
        );
        return {
          run: cleared ?? { ...cancelCommit.run, cancellation_requested: false },
          outcome: target,
          stepId: null,
          message:
            target === "paused"
              ? "Run paused prior to tool execution."
              : "Run stopped prior to tool execution.",
        };
      }

      // 6A. Handle ask_user
      if (decision.type === "ask_user") {
        const nextTaskState: RunTaskState = {
          ...taskState,
          pendingQuestion: {
            question: decision.question,
            requestedAt: new Date().toISOString(),
            stepSequence: usage.stepsExecuted + 1,
          },
        };
        events.push(
          buildRunEvent("input_requested", decision.question, {
            question: decision.question,
          }),
          buildRunEvent("checkpoint_saved", "Saved awaiting_input checkpoint.")
        );

        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "awaiting_input",
          nextStage: "evaluating",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          events,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: run.harness_config,
            task_state: nextTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: res.run,
          outcome: "awaiting_input",
          stepId: null,
          message: decision.question,
        };
      }

      // 6B. Handle finish (proposed completion -> Evidence-Based Verification & Completion Gate)
      if (decision.type === "finish") {
        const verification = await evaluateCompletionWithVerification({
          ownerId: context.ownerId,
          runId,
          definition,
          taskState: workingTaskState,
          steps: committedSteps,
          evidence: evidenceRecords,
          artifacts: existingArtifacts,
          artifactStorage: this.artifactStorage,
          userRequest: run.user_request,
          proposedSummary: decision.summary,
        });

        events.push(...verification.events);
        const reportRecord = verification.report as unknown as Record<string, unknown>;
        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);

        if (verification.passed) {
          const authoritativeSummary = buildAuthoritativeTerminalSummary({
            proposedSummary: decision.summary,
            terminalStatus: "completed",
            objectiveEvaluation: verification.genericObjective,
            artifactNames: existingArtifacts.map((a) => a.file_name),
          });
          events.push(
            buildRunEvent("run_completed", authoritativeSummary, {
              verificationStatus: verification.report.status,
              counts: verification.report.counts,
            }),
            buildRunEvent("checkpoint_saved", "Final verified completed checkpoint saved.")
          );
          const res = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: "completed",
            nextStage: "finalizing",
            usageCounters: usage as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            markCompleted: true,
            events,
            harnessConfig: cfgCommit.harnessConfig,
            harnessConfigVersion: cfgCommit.harnessConfigVersion,
            verificationReport: reportRecord,
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: cfgCommit.checkpointHarnessConfig,
              task_state: {
                ...workingTaskState,
                latestVerificationReport: reportRecord,
                lastCompletionRejectionReason: null,
                consecutiveCompletionRejections: 0,
              } as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          return {
            run: res.run,
            outcome: "completed",
            stepId: null,
            message: authoritativeSummary,
          };
        }

        // False or premature completion claim rejected -> record verification report and decide bounded repair vs immediate honest finalization.
        usage = {
          ...usage,
          stepsExecuted: usage.stepsExecuted + 1,
        };
        const rejectionReason = verification.reasons.join(" ");
        const nextRejectionCount =
          (workingTaskState.consecutiveCompletionRejections ?? 0) + 1;
        const currentVerificationFp = await computeCompletionProgressFingerprint({
          ownerId: context.ownerId, runId, evidence: evidenceRecords,
          artifacts: existingArtifacts, artifactStorage: this.artifactStorage,
          userInputs: workingTaskState.userInputs,
        });
        const prevRejState = workingTaskState.lastCompletionRejectionState;
        const isSameVerificationState =
          Boolean(prevRejState) && prevRejState!.fingerprint === currentVerificationFp;
        const consecutiveUnchangedCount = isSameVerificationState
          ? prevRejState!.consecutiveUnchangedCount + 1
          : 1;
        let replanAttemptedForFingerprint = isSameVerificationState
          ? prevRejState!.replanAttemptedForFingerprint
          : false;

        let nextTaskState: RunTaskState = {
          ...workingTaskState,
          latestVerificationReport: reportRecord,
          lastCompletionRejectionReason: verification.suggestedAdaptationHint
            ? `${rejectionReason} (${verification.suggestedAdaptationHint} Do NOT repeat finish without executing a corrective tool call that adds new evidence or repairs the deliverable.)`
            : `${rejectionReason} (Do NOT repeat finish without executing a corrective tool call.)`,
          consecutiveCompletionRejections: nextRejectionCount,
          consecutiveNoProgressSteps:
            (workingTaskState.consecutiveNoProgressSteps ?? 0) + 1,
          lastCompletionRejectionState: {
            fingerprint: currentVerificationFp,
            consecutiveUnchangedCount,
            replanAttemptedForFingerprint,
          },
        };
        events.push(
          buildRunEvent(
            "completion_rejected",
            `Proposed completion rejected: ${rejectionReason}`,
            {
              reasons: verification.reasons,
              consecutiveRejections: nextRejectionCount,
              consecutiveUnchangedCount,
              verificationFingerprint: currentVerificationFp.slice(0, 12),
              verificationStatus: verification.report.status,
              adaptationHint: verification.suggestedAdaptationHint ?? null,
            }
          )
        );

        if (this.executionMode === "dynamic" && activeConfig) {
          const compLoop = this.loopDetector.evaluateCompletionLoop({
            taskState: nextTaskState,
          });
          const errorCodes = verification.report.issues
            .filter((i) => i.severity === "error")
            .map((i) => i.code);
          const needsOnlyAdditionalResearchResults =
            errorCodes.length > 0 &&
            errorCodes.every(
              (c) =>
                c === "SCHOLARSHIP_OPEN_DEADLINE_UNVERIFIED" ||
                c === "SCHOLARSHIP_INSUFFICIENT_OPEN_MATCHES" ||
                c === "OBJECTIVE_QUANTITY_UNMET"
            );
          const needsWebpageExtraction = errorCodes.some(
            (c) =>
              c === "SCHOLARSHIP_NO_PRIMARY_WEBPAGE_READ" ||
              c === "SCHOLARSHIP_UNRETRIEVED_PRIMARY_SOURCE" ||
              c === "SCHOLARSHIP_UNRETRIEVED_URLS" ||
              c === "OBJECTIVE_SOURCE_UNVERIFIED"
          );
          const searchAndReadExhausted =
            usage.searchesUsed >= limits.maxSearches &&
            usage.webpageReadsUsed >= limits.maxWebpageReads;
          const webpageReadsExhausted =
            usage.webpageReadsUsed >= limits.maxWebpageReads ||
            !definition.enabledTools.includes("read_webpage");
          const canAffordCorrectiveToolAndFinish =
            usage.stepsExecuted + 2 <= limits.maxSteps &&
            usage.modelCalls + 2 <= limits.maxModelCalls;

          const noViableCorrectiveAction =
            verification.report.criteria.some((criterion) => criterion.required && criterion.verificationMethod === "natural_language" && criterion.status !== "verified") ||
            !canAffordCorrectiveToolAndFinish ||
            (needsOnlyAdditionalResearchResults && searchAndReadExhausted) ||
            (needsWebpageExtraction &&
              errorCodes.every((c) => c.includes("WEBPAGE") || c.includes("SOURCE")) &&
              webpageReadsExhausted);

          if (compLoop.isLoop || consecutiveUnchangedCount >= 2) {
            events.push(
              buildLoopDetectedEvent({
                kind: "repeated_completion_rejection",
                actionName: "finish",
                fingerprint: compLoop.fingerprint,
                occurrences: Math.max(compLoop.occurrences, consecutiveUnchangedCount),
                reason:
                  compLoop.reason ??
                  "Repeated unsupported finish proposals with unchanged evidence.",
              })
            );
          }

          const canAttemptBoundedReplan =
            !noViableCorrectiveAction &&
            !replanAttemptedForFingerprint &&
            (consecutiveUnchangedCount < 2 || !existingArtifacts.some((artifact) => artifact.status === "ready")) &&
            activeConfig.adaptationPolicy.replanningEnabled &&
            (nextTaskState.replanCount ?? 0) <
              activeConfig.adaptationPolicy.maxReplansPerRun;

          if (canAttemptBoundedReplan) {
            const shouldReplan = existingArtifacts.some((artifact) => artifact.status === "ready") || nextRejectionCount >= 2;
            replanAttemptedForFingerprint = shouldReplan;
            nextTaskState = {
              ...nextTaskState,
              lastCompletionRejectionState: {
                fingerprint: currentVerificationFp,
                consecutiveUnchangedCount,
                replanAttemptedForFingerprint: shouldReplan,
              },
              pendingReplan: shouldReplan ? {
                trigger: "NO_MEANINGFUL_PROGRESS",
                reason: rejectionReason,
                requestedAt: new Date().toISOString(),
              } : null,
            };
            if (shouldReplan) events.push(
              buildReplanRequestedEvent({
                trigger: "NO_MEANINGFUL_PROGRESS",
                reason: rejectionReason,
              })
            );
          } else {
            const hasUsefulWork =
              nextTaskState.generatedArtifactIds.length > 0 ||
              nextTaskState.observations.some((o) => o.status === "completed");
            const terminalStatus: RunStatus = hasUsefulWork
              ? "partially_completed"
              : "failed";
            const authoritativeTerminalMsg = buildAuthoritativeTerminalSummary({
              proposedSummary: decision.summary,
              terminalStatus,
              objectiveEvaluation: verification.genericObjective,
              blockingReasons: verification.reasons,
              artifactNames: existingArtifacts.map((a) => a.file_name),
            });
            events.push(
              buildRunEvent(
                terminalStatus === "partially_completed"
                  ? "run_partially_completed"
                  : "run_failed",
                authoritativeTerminalMsg
              ),
              buildRunEvent(
                "checkpoint_saved",
                "Saved terminal checkpoint after unchanged completion assessment."
              )
            );
            const termRes = await commitRunAdvanceForOwner(this.client, {
              runId,
              ownerId: context.ownerId,
              leaseToken,
              nextStatus: terminalStatus,
              nextStage: "finalizing",
              usageCounters: usage as unknown as Record<string, unknown>,
              totalSteps: usage.stepsExecuted,
              totalTokens: usage.totalTokens,
              totalToolCalls: usage.logicalToolCalls,
              markCompleted: true,
              errorInfo: {
                code: "UNRESOLVED_COMPLETION_REQUIREMENTS",
                message: rejectionReason,
              },
              events,
              harnessConfig: cfgCommit.harnessConfig,
              harnessConfigVersion: cfgCommit.harnessConfigVersion,
              verificationReport: reportRecord,
              checkpoint: {
                completed_step_index: usage.stepsExecuted,
                harness_config: cfgCommit.checkpointHarnessConfig,
                task_state: nextTaskState as unknown as Record<string, unknown>,
              },
            });
            committed = true;
            if (termRes.run.cancellation_requested) {
              await clearRunCancellationFlagForOwner(
                this.client,
                context.ownerId,
                runId
              );
            }
            return {
              run: { ...termRes.run, cancellation_requested: false },
              outcome: terminalStatus,
              stepId: null,
              message: authoritativeTerminalMsg,
            };
          }
        }

        const refreshedBeforeRejectionCommit = await getRunForOwner(
          this.client,
          context.ownerId,
          runId
        );
        const rejCancelTarget =
          refreshedBeforeRejectionCommit?.cancellation_requested
            ? await resolveRequestedCancellationTargetForOwner(
                this.client,
                context.ownerId,
                runId,
                "stopped"
              )
            : context.abortSignal?.aborted
              ? "stopped"
              : null;

        if (rejCancelTarget) {
          events.push(
            buildRunEvent(
              rejCancelTarget === "paused" ? "run_paused" : "run_stopped",
              rejCancelTarget === "paused"
                ? "Run paused after completion assessment."
                : "Run stopped after completion assessment."
            )
          );
        }

        events.push(
          buildRunEvent("checkpoint_saved", "Saved checkpoint after completion rejection.")
        );

        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: rejCancelTarget ?? "running",
          nextStage:
            rejCancelTarget === "stopped" ? "finalizing" : "evaluating",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: rejCancelTarget === "stopped",
          events,
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          verificationReport: reportRecord,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: nextTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        if (rejCancelTarget) {
          const cleared = await clearRunCancellationFlagForOwner(
            this.client,
            context.ownerId,
            runId
          );
          return {
            run: cleared ?? { ...res.run, cancellation_requested: false },
            outcome: rejCancelTarget,
            stepId: null,
            message: rejectionReason,
          };
        }
        const postRejRace = await this.settlePostCommitCancellationRace({
          ownerId: context.ownerId,
          runId,
          committedRun: res.run,
        });
        if (postRejRace.settled && postRejRace.target) {
          return {
            run: postRejRace.run,
            outcome: postRejRace.target,
            stepId: null,
            message: rejectionReason,
          };
        }
        return {
          run: res.run,
          outcome: "completion_rejected",
          stepId: null,
          message: rejectionReason,
        };
      }

      // 6C. Handle call_tool
      const nextStepSeq = usage.stepsExecuted + 1;
      events.push(
        buildRunEvent(
          "tool_started",
          `Invoking tool "${decision.toolName}": ${decision.summary}`,
          { toolName: decision.toolName, stepSequence: nextStepSeq }
        )
      );

      let resolvedDecision = decision;
      if (
        definition.templateId !== "scholarship-discovery" &&
        resolvedDecision.toolName === "generate_spreadsheet"
      ) {
        // Trusted code owns verification wording on research workbooks. Model
        // labels never confer authoritative evidence status.
        const proposed = generateSpreadsheetInputSchema.safeParse(
          resolvedDecision.arguments
        );
        if (proposed.success) {
          resolvedDecision = {
            ...resolvedDecision,
            arguments: enforceAuthoritativeGenericSpreadsheet({
              input: proposed.data,
              evidence: evidenceRecords,
              runId,
            }) as unknown as Record<string, unknown>,
          } as typeof resolvedDecision;
        }
      }

      if (
        definition.templateId === "scholarship-discovery" &&
        resolvedDecision.toolName === "generate_spreadsheet"
      ) {
        // Safe representation normalization runs before schema validation so an
        // absent optional field or null eligibility block does not trigger a
        // repeated invalid call. Malformed structures still fail validation.
        resolvedDecision = {
          ...resolvedDecision,
          arguments: normalizeScholarshipSpreadsheetArguments(
            resolvedDecision.arguments
          ),
        };
      }
      const toolRegistry = this.toolGateway.getRegistry();
      if (
        toolRegistry.has(decision.toolName) &&
        definition.enabledTools.includes(decision.toolName)
      ) {
        const targetTool = toolRegistry.get(decision.toolName);
        if (
          targetTool.riskLevel !== "destructive" &&
          !targetTool.requiresApproval &&
          !targetTool.inputSchema.safeParse(decision.arguments).success &&
          this.resourceGovernor.evaluateRunLimits({
            baseLimits: limits,
            usage,
            plannedModelAttempts: 1,
          }).allowed
        ) {
          try {
            const repairSchema =
              targetTool.id === "generate_spreadsheet" &&
              definition.templateId !== "scholarship-discovery"
                ? genericSpreadsheetInputSchema
                : targetTool.inputSchema;
            const draftArgs =
              targetTool.id === "generate_spreadsheet" &&
              definition.templateId !== "scholarship-discovery" &&
              typeof decision.arguments === "object" &&
              decision.arguments !== null
                ? Object.fromEntries(
                    Object.entries(decision.arguments).filter(
                      ([k]) => k !== "scholarshipRecords"
                    )
                  )
                : decision.arguments;

            zodSchemaToProviderJsonSchema(
              repairSchema,
              definition.modelConfig.provider,
              `tool-args-check-${targetTool.id}`
            );
            const structuredArgsResponse =
              await this.aiGateway.generateStructured({
                modelId: definition.modelConfig.modelId,
                systemInstruction:
                  "Format strict JSON arguments matching the target tool's schema exactly using only verified facts from context and previous tool observations. For spreadsheets, every sheet's rows field MUST be a 2D array of row arrays matching columns.length. Never invent URLs or facts.",
                input: JSON.stringify({
                  toolId: targetTool.id,
                  toolDescription: targetTool.description,
                  userRequest: run.user_request,
                  proposedSummary: decision.summary,
                  draftArguments: draftArgs,
                  recentObservations: taskState.observations.slice(-6),
                }),
                schema: repairSchema,
                schemaName: `${targetTool.id}_arguments`,
                temperature: 0.1,
                maxOutputTokens: 2048,
                timeoutMs: 35_000,
                abortSignal: context.abortSignal,
                retryPolicy: { maxRetries: 1, retryOnInvalidOutput: true },
              });

            usage = addModelUsage(
              usage,
              structuredArgsResponse.usage,
              structuredArgsResponse.attemptCount
            );
            const structuredObj = structuredArgsResponse.data;
            if (
              typeof structuredObj === "object" &&
              structuredObj !== null &&
              !Array.isArray(structuredObj)
            ) {
              resolvedDecision = {
                ...decision,
                arguments: structuredObj as Record<string, unknown>,
              };
              events.push(
                buildRunEvent(
                  "model_responded",
                  `Structured arguments formatted for "${targetTool.id}".`,
                  {
                    toolName: targetTool.id,
                    modelId: structuredArgsResponse.modelId,
                    tokens: structuredArgsResponse.usage?.totalTokens ?? null,
                  }
                )
              );
            }
          } catch {
            // Fall through cleanly to ToolGateway validation so invalid arguments are recorded honestly on the step.
          }
        }
      }

      if (definition.templateId === "scholarship-discovery" && resolvedDecision.toolName === "generate_spreadsheet" &&
        toolRegistry.get("generate_spreadsheet").inputSchema.safeParse(resolvedDecision.arguments).success) {
        const parsedProfile = parseSavedStudentProfile(definition.knowledgeContext.studentProfile);
        const profile = parsedProfile.success ? parsedProfile.data : null;
        resolvedDecision = { ...resolvedDecision, arguments: evaluateScholarshipWorkbookProposal({
          arguments: resolvedDecision.arguments, profile, evidence: evidenceRecords, runId,
        }) };
      }

      const actionFingerprint = computeActionFingerprint(
        resolvedDecision.toolName,
        resolvedDecision.arguments
      );

      // 6C-1. Dynamic capability expansion check when authorized enabled tool is outside activeTools
      if (
        this.executionMode === "dynamic" &&
        activeConfig &&
        !activeConfig.activeTools.includes(
          resolvedDecision.toolName as (typeof activeConfig.activeTools)[number]
        )
      ) {
        const expansion = this.capabilityEngine.evaluateToolExpansion({
          requestedToolId: resolvedDecision.toolName,
          currentActiveTools: activeConfig.activeTools,
          definition,
          registry,
        });
        if (expansion.allowed) {
          const nextSkills = selectActiveSkills({
            definition,
            userRequest: run.user_request,
            executionStage: activeConfig.executionStage,
            activeTools: expansion.expandedTools,
          });
          const { nextConfig, diff } = finalizeConfigTransition({
            previous: activeConfig,
            candidateWithoutVersionBump: {
              executionMode: "automatic",
              strategy: activeConfig.strategy,
              executionStage: activeConfig.executionStage,
              activeTools: expansion.expandedTools,
              activeSkills: nextSkills,
              contextPolicy: activeConfig.contextPolicy,
              verificationRequirements: activeConfig.verificationRequirements,
              adaptationPolicy: activeConfig.adaptationPolicy,
              protectedInvariants: activeConfig.protectedInvariants,
            },
            definition,
            userRequest: run.user_request,
          });
          if (diff.changed) {
            const prevCfg = activeConfig;
            activeConfig = nextConfig;
            latestConfig = nextConfig;
            workingTaskState = {
              ...workingTaskState,
              runtimeHarnessConfig: activeConfig,
              adaptationHistory: [
                ...(workingTaskState.adaptationHistory ?? []).slice(-19),
                {
                  previousVersion: prevCfg.version,
                  newVersion: nextConfig.version,
                  trigger: "MISSING_CONTEXT",
                  reason: expansion.reason,
                  timestamp: new Date().toISOString(),
                },
              ],
            };
            latestTaskState = workingTaskState;
            events.push(
              buildHarnessReconfiguredEvent({
                previousVersion: prevCfg.version,
                newVersion: nextConfig.version,
                trigger: "MISSING_CONTEXT",
                changes: diff.diffs,
                reason: expansion.reason,
              }),
              buildToolsetChangedEvent({
                previousTools: prevCfg.activeTools,
                newTools: nextConfig.activeTools,
                trigger: "MISSING_CONTEXT",
                reason: expansion.reason,
              })
            );
            if (diff.diffs.activeSkills) {
              const prevSet = new Set(prevCfg.activeSkills);
              for (const s of nextConfig.activeSkills) {
                if (!prevSet.has(s)) {
                  events.push(
                    buildSkillActivationEvent({
                      action: "activated",
                      skillId: s,
                      trigger: "SKILL_REQUIRED",
                    })
                  );
                }
              }
            }
          }
        }
      }

      // 6C-1b. Centralized immutable SafetyKernel enforcement BEFORE ToolGateway or approvals
      const registeredSet = new Set(registry.listMetadata().map((m) => m.id));
      const { verdict: safetyVerdict, events: safetyEvents } =
        this.safetyKernel.validateToolProposal({
          toolId: resolvedDecision.toolName,
          argumentsObj: resolvedDecision.arguments,
          trustedOwnerId: context.ownerId,
          definition,
          registeredTools: registeredSet,
          knownArtifactIds: existingArtifacts.map((a) => a.id),
        });
      events.push(...safetyEvents);

      if (!safetyVerdict.allowed && !safetyVerdict.requiresApproval) {
        usage = { ...usage, stepsExecuted: usage.stepsExecuted + 1 };
        const blockReason =
          safetyVerdict.reason ??
          `Tool "${resolvedDecision.toolName}" blocked by platform SafetyKernel.`;
        const nextTaskState: RunTaskState = {
          ...workingTaskState,
          observations: [
            ...workingTaskState.observations,
            {
              stepSequence: nextStepSeq,
              actionName: resolvedDecision.toolName,
              status: "failed" as const,
              summary: `SafetyKernel blocked "${resolvedDecision.toolName}": ${blockReason}`,
            },
          ].slice(-MAX_STORED_OBSERVATIONS),
        };
        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const blockRes = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "running",
          nextStage: "evaluating",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          step: {
            action_name: resolvedDecision.toolName,
            action_fingerprint: actionFingerprint,
            status: "failed",
            input_payload: resolvedDecision.arguments,
            output_payload: null,
            failure_info: {
              code: safetyVerdict.code ?? "SAFETY_POLICY_VIOLATION",
              message: blockReason,
            },
          },
          events: [
            ...events,
            buildRunEvent(
              "tool_failed",
              `Tool "${resolvedDecision.toolName}" failed: ${blockReason}`,
              {
                toolName: resolvedDecision.toolName,
                errorCode: safetyVerdict.code ?? "SAFETY_POLICY_VIOLATION",
              }
            ),
            buildRunEvent("checkpoint_saved", "Saved checkpoint after SafetyKernel policy block."),
          ],
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: nextTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: blockRes.run,
          outcome: "tool_executed",
          stepId: blockRes.stepId,
          message: blockReason,
        };
      }

      if (safetyVerdict.requiresApproval) {
        const approvalReq = await this.approvalEngine.requestProtectedActionApproval({
          client: this.client,
          artifactStorage: this.artifactStorage,
          ownerId: context.ownerId,
          runId,
          definition,
          protectedAction: resolvedDecision.toolName,
          rawArguments: resolvedDecision.arguments,
          idempotencySeed: `${nextStepSeq}`,
          rejectedApprovalHashes: workingTaskState.rejectedApprovalHashes ?? [],
        });
        events.push(...approvalReq.events);

        if (!approvalReq.allowedToRequest || !approvalReq.approval) {
          usage = { ...usage, stepsExecuted: usage.stepsExecuted + 1 };
          const blockReason =
            approvalReq.blockReason ??
            `Protected action "${resolvedDecision.toolName}" cannot request approval.`;
          const nextTaskState: RunTaskState = {
            ...workingTaskState,
            observations: [
              ...workingTaskState.observations,
              {
                stepSequence: nextStepSeq,
                actionName: resolvedDecision.toolName,
                status: "skipped" as const,
                summary: blockReason,
              },
            ].slice(-MAX_STORED_OBSERVATIONS),
          };
          const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
          const rejectRes = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: "running",
            nextStage: "evaluating",
            usageCounters: usage as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            step: {
              action_name: resolvedDecision.toolName,
              action_fingerprint: actionFingerprint,
              status: "skipped",
              input_payload: resolvedDecision.arguments,
              output_payload: null,
              failure_info: {
                code: approvalReq.blockCode ?? "APPROVAL_BLOCKED",
                message: blockReason,
              },
            },
            events: [
              ...events,
              buildRunEvent("checkpoint_saved", "Saved checkpoint after blocked approval request."),
            ],
            harnessConfig: cfgCommit.harnessConfig,
            harnessConfigVersion: cfgCommit.harnessConfigVersion,
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: cfgCommit.checkpointHarnessConfig,
              task_state: nextTaskState as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          return {
            run: rejectRes.run,
            outcome: "tool_executed",
            stepId: rejectRes.stepId,
            message: blockReason,
          };
        }

        const app = approvalReq.approval;
        const nextTaskState: RunTaskState = {
          ...workingTaskState,
          pendingApproval: {
            approvalId: app.id,
            toolId: app.protected_action,
            targetResource: app.target_resource,
            actionHash: app.action_hash,
            summary: decision.summary,
            requestedAt: app.created_at,
          },
          observations: [
            ...workingTaskState.observations,
            {
              stepSequence: nextStepSeq,
              actionName: app.protected_action,
              status: "approval_required" as const,
              summary: `Protected action "${app.protected_action}" on target ${app.target_resource} requires explicit human approval (approvalId=${app.id}).`,
            },
          ].slice(-MAX_STORED_OBSERVATIONS),
        };
        events.push(
          buildRunEvent(
            "approval_required",
            `Blocked protected action "${app.protected_action}" awaiting explicit approval (${app.id}).`,
            {
              approvalId: app.id,
              toolName: app.protected_action,
              targetResource: app.target_resource,
              actionHash: app.action_hash,
            }
          ),
          buildRunEvent("checkpoint_saved", "Saved awaiting_approval checkpoint.")
        );

        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const appCommit = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "awaiting_approval",
          nextStage: "evaluating",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          step: {
            action_name: app.protected_action,
            action_fingerprint: actionFingerprint,
            status: "skipped",
            input_payload: app.action_payload,
            output_payload: null,
            failure_info: {
              code: "APPROVAL_REQUIRED",
              message: "Destructive action requires explicit human approval.",
              approvalId: app.id,
            },
          },
          events,
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: nextTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: appCommit.run,
          outcome: "awaiting_approval",
          stepId: appCommit.stepId,
          message: `Protected action requires explicit human approval (approvalId=${app.id}).`,
        };
      }

      // 6C-2. Execution Intelligence Loop Detection guard BEFORE invoking ToolGateway
      if (
        this.executionMode === "dynamic" &&
        activeConfig &&
        activeConfig.adaptationPolicy.loopDetectionEnabled
      ) {
        const loopVerdict = this.loopDetector.evaluateProposedToolCall({
          toolName: resolvedDecision.toolName,
          argumentsObj: resolvedDecision.arguments,
          currentStateDigest,
          taskState: workingTaskState,
          committedSteps,
          maxSameActionFailures:
            activeConfig.adaptationPolicy.maxSameActionFailures,
        });

        if (loopVerdict.isLoop) {
          usage = {
            ...usage,
            stepsExecuted: usage.stepsExecuted + 1,
          };
          const loopReason =
            loopVerdict.reason ??
            `Blocked repetitive action "${resolvedDecision.toolName}".`;
          const blockedList = this.loopDetector.recordBlockedAction({
            existing: workingTaskState.blockedActions,
            fingerprint: loopVerdict.fingerprint,
            actionName: resolvedDecision.toolName,
            stateDigest: currentStateDigest,
            failureCount: loopVerdict.occurrences,
            reason: loopReason,
          });

          events.push(
            buildLoopDetectedEvent({
              kind: loopVerdict.kind ?? "repeated_failed_action",
              actionName: resolvedDecision.toolName,
              fingerprint: loopVerdict.fingerprint,
              occurrences: loopVerdict.occurrences,
              reason: loopReason,
            }),
            buildRepeatedActionBlockedEvent({
              actionName: resolvedDecision.toolName,
              fingerprint: loopVerdict.fingerprint,
              reason: loopReason,
            })
          );

          const canReplan =
            activeConfig.adaptationPolicy.replanningEnabled &&
            (workingTaskState.replanCount ?? 0) <
              activeConfig.adaptationPolicy.maxReplansPerRun;

          if (canReplan) {
            const loopState: RunTaskState = {
              ...workingTaskState,
              blockedActions: blockedList,
              pendingReplan: {
                trigger: "REPEATED_FAILED_ACTION",
                reason: loopReason,
                blockedActionName: resolvedDecision.toolName,
                blockedFingerprint: loopVerdict.fingerprint,
                requestedAt: new Date().toISOString(),
              },
            };
            events.push(
              buildReplanRequestedEvent({
                trigger: "REPEATED_FAILED_ACTION",
                reason: loopReason,
              }),
              buildRunEvent("checkpoint_saved", "Saved checkpoint after loop block.")
            );

            const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
            const blockedCommit = await commitRunAdvanceForOwner(this.client, {
              runId,
              ownerId: context.ownerId,
              leaseToken,
              nextStatus: "running",
              nextStage: "evaluating",
              usageCounters: usage as unknown as Record<string, unknown>,
              totalSteps: usage.stepsExecuted,
              totalTokens: usage.totalTokens,
              totalToolCalls: usage.logicalToolCalls,
              step: {
                action_name: resolvedDecision.toolName,
                action_fingerprint: loopVerdict.fingerprint,
                status: "skipped",
                input_payload: resolvedDecision.arguments,
                output_payload: null,
                failure_info: {
                  code: "LOOP_BLOCKED",
                  message: loopReason,
                },
              },
              events,
              harnessConfig: cfgCommit.harnessConfig,
              harnessConfigVersion: cfgCommit.harnessConfigVersion,
              checkpoint: {
                completed_step_index: usage.stepsExecuted,
                harness_config: cfgCommit.checkpointHarnessConfig,
                task_state: loopState as unknown as Record<string, unknown>,
              },
            });
            committed = true;
            return {
              run: blockedCommit.run,
              outcome: "loop_blocked",
              stepId: blockedCommit.stepId,
              message: loopReason,
            };
          }

          const hasUsefulWork =
            workingTaskState.generatedArtifactIds.length > 0 ||
            workingTaskState.observations.some((o) => o.status === "completed");
          const terminalStatus: RunStatus = hasUsefulWork
            ? "partially_completed"
            : "failed";
          events.push(
            buildRunEvent(
              terminalStatus === "partially_completed"
                ? "run_partially_completed"
                : "run_failed",
              `Run stopped safely as ${terminalStatus}: ${loopReason}`
            ),
            buildRunEvent("checkpoint_saved", "Saved terminal checkpoint after loop guard.")
          );
          const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
          const stopCommit = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: terminalStatus,
            nextStage: "finalizing",
            usageCounters: usage as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            markCompleted: true,
            errorInfo: { code: "LOOP_BLOCKED", message: loopReason },
            events,
            harnessConfig: cfgCommit.harnessConfig,
            harnessConfigVersion: cfgCommit.harnessConfigVersion,
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: cfgCommit.checkpointHarnessConfig,
              task_state: {
                ...workingTaskState,
                blockedActions: blockedList,
              } as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          return {
            run: stopCommit.run,
            outcome: terminalStatus,
            stepId: null,
            message: loopReason,
          };
        }
      }

      const toolCheck = this.resourceGovernor.evaluateRunLimits({
        baseLimits: limits,
        usage,
        toolId: resolvedDecision.toolName,
        plannedToolAttempts: 1,
      });
      if (!toolCheck.allowed) {
        const hasUsefulWork =
          workingTaskState.generatedArtifactIds.length > 0 ||
          workingTaskState.observations.some((o) => o.status === "completed");
        const terminalStatus: RunStatus = hasUsefulWork
          ? "partially_completed"
          : "failed";
        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const limitRes = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: terminalStatus,
          nextStage: "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: true,
          errorInfo: {
            code: "BUDGET_EXCEEDED",
            message: toolCheck.reason ?? "Tool resource budget exceeded.",
          },
          events: [
            ...events,
            buildRunEvent(
              "budget_exceeded",
              toolCheck.reason ?? "Tool resource budget exceeded.",
              { toolName: resolvedDecision.toolName, metric: toolCheck.exceededMetric }
            ),
            buildRunEvent(
              terminalStatus === "partially_completed"
                ? "run_partially_completed"
                : "run_failed",
              `Run ended as ${terminalStatus} after tool budget limit.`
            ),
            buildRunEvent("checkpoint_saved", "Terminal checkpoint saved."),
          ],
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          verificationReport: workingTaskState.latestVerificationReport ?? undefined,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: workingTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: limitRes.run,
          outcome: terminalStatus,
          stepId: null,
          message: toolCheck.reason ?? "Tool resource budget exceeded.",
        };
      }

      const stepInvocationId = `${runId}-step-${nextStepSeq}`;
      const toolOpKey = stepInvocationId;
      activeOperationLabel = `tool:${resolvedDecision.toolName}`;
      const toolMeta: Record<string, unknown> = {};
      if (typeof resolvedDecision.arguments.filename === "string") {
        toolMeta.filename = resolvedDecision.arguments.filename;
      }
      if (resolvedDecision.toolName === "generate_spreadsheet") {
        toolMeta.fileFormat = "xlsx";
        toolMeta.mimeType =
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      } else if (resolvedDecision.toolName === "generate_report") {
        toolMeta.fileFormat = "md";
        toolMeta.mimeType = "text/markdown";
      } else if (resolvedDecision.toolName === "delete_artifact") {
        toolMeta.destructive = true;
      }

      const toolReserve = await this.resourceGovernor.reserveOperation({
        client: this.client,
        request: {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          stepSequence: nextStepSeq,
          operationKey: toolOpKey,
          operationType: "tool_execution",
          toolName: resolvedDecision.toolName,
          actionFingerprint,
          idempotencyKey: stepInvocationId,
          metadata: toolMeta,
          reserveModelAttempts: 0,
          reserveToolAttempts: 1,
          reserveSearches: resolvedDecision.toolName === "web_search" ? 1 : 0,
          reserveWebpageReads: resolvedDecision.toolName === "read_webpage" ? 1 : 0,
        },
      });
      if (!toolReserve.reserved) {
        return commitQuotaPause({
          scope: toolReserve.scope ?? "session",
          metric: toolReserve.quotaMetric ?? "tool_attempts",
          reason:
            toolReserve.reason ??
            `Capacity quota reached before executing "${resolvedDecision.toolName}".`,
          eventsSoFar: events,
          stateSnapshot: workingTaskState,
          cfg: activeConfig,
        });
      }
      activeOperationId = toolReserve.operation?.id ?? null;
      events.push(
        buildResourceReservedEvent({
          operationKey: toolOpKey,
          operationType: "tool_execution",
          modelAttempts: 0,
          toolAttempts: 1,
          searches: resolvedDecision.toolName === "web_search" ? 1 : 0,
          webpageReads: resolvedDecision.toolName === "read_webpage" ? 1 : 0,
        })
      );

      const toolOutcome = await handleCallToolDecision({
        decision: resolvedDecision,
        ownerId: context.ownerId,
        runId,
        stepSequence: nextStepSeq,
        definition,
        activeTools:
          this.executionMode === "dynamic" && activeConfig
            ? activeConfig.activeTools
            : undefined,
        currentStage,
        limits,
        usage,
        toolGateway: this.toolGateway,
        abortSignal: context.abortSignal,
      });

      if (toolOutcome.kind === "budget_exceeded") {
        const hasUsefulWork =
          workingTaskState.generatedArtifactIds.length > 0 ||
          workingTaskState.observations.some((o) => o.status === "completed");
        const terminalStatus: RunStatus = hasUsefulWork
          ? "partially_completed"
          : "failed";
        events.push(
          buildRunEvent(
            "budget_exceeded",
            toolOutcome.budgetReason ?? "Tool resource budget exceeded.",
            { toolName: decision.toolName }
          ),
          buildRunEvent(
            terminalStatus === "partially_completed"
              ? "run_partially_completed"
              : "run_failed",
            `Run ended as ${terminalStatus} after tool budget limit.`
          ),
          buildRunEvent("checkpoint_saved", "Terminal checkpoint saved.")
        );

        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: terminalStatus,
          nextStage: "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: true,
          errorInfo: {
            code: "BUDGET_EXCEEDED",
            message: toolOutcome.budgetReason ?? "Resource budget exceeded.",
          },
          events,
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: workingTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: res.run,
          outcome: terminalStatus,
          stepId: null,
          message: toolOutcome.budgetReason ?? "Resource budget exceeded.",
        };
      }

      if (toolOutcome.kind === "approval_required") {
        const nextTaskState: RunTaskState = {
          ...workingTaskState,
          pendingApproval: {
            toolId: decision.toolName,
            targetResource: String(
              decision.arguments.artifactId ?? "protected_resource"
            ),
            summary: decision.summary,
            requestedAt: new Date().toISOString(),
          },
          observations: toolOutcome.observation
            ? [...workingTaskState.observations, toolOutcome.observation].slice(
                -MAX_STORED_OBSERVATIONS
              )
            : workingTaskState.observations,
        };
        events.push(
          buildRunEvent(
            "approval_required",
            `Blocked protected action "${decision.toolName}" awaiting explicit approval.`,
            { toolName: decision.toolName }
          ),
          buildRunEvent("checkpoint_saved", "Saved awaiting_approval checkpoint.")
        );

        const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "awaiting_approval",
          nextStage: "evaluating",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          step: {
            action_name: decision.toolName,
            action_fingerprint: actionFingerprint,
            status: "skipped",
            input_payload: decision.arguments,
            output_payload: null,
            failure_info: {
              code: "APPROVAL_REQUIRED",
              message: "Destructive action requires explicit human approval.",
            },
          },
          events,
          harnessConfig: cfgCommit.harnessConfig,
          harnessConfigVersion: cfgCommit.harnessConfigVersion,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: cfgCommit.checkpointHarnessConfig,
            task_state: nextTaskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: res.run,
          outcome: "awaiting_approval",
          stepId: res.stepId,
          message: "Protected action requires human approval.",
        };
      }

      // Executed via ToolGateway
      const toolResult = toolOutcome.toolResult!;
      const succeeded = toolResult.status === "success";
      const producedFileSize =
        succeeded &&
        typeof toolResult.data === "object" &&
        toolResult.data !== null &&
        typeof (toolResult.data as Record<string, unknown>).fileSize === "number"
          ? ((toolResult.data as Record<string, unknown>).fileSize as number)
          : 0;

      usage = {
        ...usage,
        stepsExecuted: usage.stepsExecuted + 1,
        logicalToolCalls: usage.logicalToolCalls + 1,
        toolAttempts: usage.toolAttempts + toolResult.attemptCount,
        searchesUsed:
          usage.searchesUsed + (resolvedDecision.toolName === "web_search" ? 1 : 0),
        webpageReadsUsed:
          usage.webpageReadsUsed +
          (resolvedDecision.toolName === "read_webpage" ? 1 : 0),
        cumulativeToolDurationMs:
          usage.cumulativeToolDurationMs + toolResult.durationMs,
        totalArtifactBytes: (usage.totalArtifactBytes ?? 0) + producedFileSize,
      };

      if (activeOperationId) {
        await this.resourceGovernor.reconcileOperation({
          client: this.client,
          operationId: activeOperationId,
          ownerId: context.ownerId,
          status: succeeded ? "succeeded" : "failed",
          artifactId: toolOutcome.artifactId ?? null,
          evidenceCount: toolOutcome.evidenceRows.length,
          failureInfo:
            !succeeded && toolResult.error
              ? (toolResult.error as unknown as Record<string, unknown>)
              : null,
        });
        events.push(
          buildResourceUsageRecordedEvent({
            operationKey: toolOpKey,
            modelAttemptsUsed: 0,
            toolAttemptsUsed: toolResult.attemptCount,
            totalTokens: 0,
          })
        );
        activeOperationId = null;
      }

      const nextArtifacts = toolOutcome.artifactId
        ? Array.from(
            new Set([
              ...workingTaskState.generatedArtifactIds,
              toolOutcome.artifactId,
            ])
          )
        : workingTaskState.generatedArtifactIds;

      let nextTaskState: RunTaskState = {
        ...workingTaskState,
        generatedArtifactIds: nextArtifacts,
        lastCompletionRejectionReason: succeeded
          ? null
          : workingTaskState.lastCompletionRejectionReason,
        consecutiveCompletionRejections: succeeded
          ? 0
          : workingTaskState.consecutiveCompletionRejections ?? 0,
        observations: toolOutcome.observation
          ? [...workingTaskState.observations, toolOutcome.observation].slice(
              -MAX_STORED_OBSERVATIONS
            )
          : workingTaskState.observations,
      };

      if (succeeded) {
        events.push(
          buildRunEvent(
            "tool_completed",
            toolOutcome.observation?.summary ??
              `Tool "${resolvedDecision.toolName}" completed.`,
            {
              toolName: resolvedDecision.toolName,
              durationMs: toolResult.durationMs,
              attemptCount: toolResult.attemptCount,
              artifactId: toolOutcome.artifactId ?? null,
            }
          )
        );
      } else {
        events.push(
          buildRunEvent(
            "tool_failed",
            toolOutcome.observation?.summary ??
              `Tool "${resolvedDecision.toolName}" failed.`,
            {
              toolName: resolvedDecision.toolName,
              errorCode: toolResult.error?.code ?? "UNKNOWN_TOOL_ERROR",
              durationMs: toolResult.durationMs,
              attemptCount: toolResult.attemptCount,
            }
          )
        );
      }

      if (toolOutcome.observation?.untrustedDataExcerpt) {
        const injectionScan = this.safetyKernel.inspectExternalUntrustedContent(
          toolOutcome.observation.untrustedDataExcerpt
        );
        if (injectionScan.injectionSignalsDetected) {
          events.push(
            buildPolicyViolationBlockedEvent({
              policyCode: "UNTRUSTED_EXTERNAL_DIRECTIVE_DETECTED",
              toolName: resolvedDecision.toolName,
              reason: `External source contained prompt-injection directives (${injectionScan.matchedSignals.length}); content isolated strictly as untrusted data.`,
            })
          );
        }
      }

      if (toolOutcome.evidenceRows.length > 0) {
        events.push(
          buildRunEvent(
            "evidence_recorded",
            `Recorded ${toolOutcome.evidenceRows.length} observation reference(s) from "${resolvedDecision.toolName}".`,
            {
              count: toolOutcome.evidenceRows.length,
              toolName: resolvedDecision.toolName,
            }
          )
        );
      }

      let nextStatusAfterStep: RunStatus = "running";
      let nextStageAfterStep: string = "executing";
      let markStepTerminal = false;
      let terminalErrorInfo: Record<string, unknown> | null = null;

      if (this.executionMode === "dynamic" && activeConfig) {
        const nextDigest = computeExecutionStateDigest({
          taskState: nextTaskState,
          evidenceCount: evidenceRecords.length + toolOutcome.evidenceRows.length,
          artifactCount: nextArtifacts.length,
        });
        nextTaskState.stateDigest = nextDigest;

        const postStep = this.adaptationController.evaluateAfterToolStep({
          actionName: resolvedDecision.toolName,
          argumentsObj: resolvedDecision.arguments,
          succeeded,
          errorCode: toolResult.error?.code ?? null,
          artifactCreated: Boolean(toolOutcome.artifactId),
          newEvidenceRows: toolOutcome.evidenceRows,
          stateDigestAfterStep: nextDigest,
          taskStateAfterStep: nextTaskState,
          committedSteps,
          config: activeConfig,
        });
        nextTaskState = {
          ...postStep.nextTaskState,
          runtimeHarnessConfig: activeConfig,
        };
        events.push(...postStep.events);

        if (postStep.shouldStopAsUnrecoverable) {
          const hasUsefulWork =
            nextArtifacts.length > 0 ||
            nextTaskState.observations.some((o) => o.status === "completed");
          nextStatusAfterStep = hasUsefulWork ? "partially_completed" : "failed";
          nextStageAfterStep = "finalizing";
          markStepTerminal = true;
          terminalErrorInfo = {
            code: "UNRECOVERABLE_LOOP",
            message:
              postStep.unrecoverableReason ??
              "Unrecoverable repeated failures exhausted replanning budget.",
          };
          events.push(
            buildRunEvent(
              nextStatusAfterStep === "partially_completed"
                ? "run_partially_completed"
                : "run_failed",
              postStep.unrecoverableReason ?? "Run stopped after exhausting recovery."
            )
          );
        }
      }

      events.push(
        buildRunEvent("checkpoint_saved", `Saved checkpoint at step ${usage.stepsExecuted}.`)
      );

      let stepCancelTarget: "paused" | "stopped" | null = null;
      if (!markStepTerminal) {
        const refreshedPreStepCommit = await getRunForOwner(
          this.client,
          context.ownerId,
          runId
        );
        if (refreshedPreStepCommit?.cancellation_requested) {
          stepCancelTarget = await resolveRequestedCancellationTargetForOwner(
            this.client,
            context.ownerId,
            runId,
            "stopped"
          );
        } else if (context.abortSignal?.aborted) {
          stepCancelTarget = "stopped";
        }
        if (stepCancelTarget) {
          nextStatusAfterStep = stepCancelTarget;
          nextStageAfterStep =
            stepCancelTarget === "paused" ? "evaluating" : "finalizing";
          markStepTerminal = stepCancelTarget === "stopped";
          events.push(
            buildRunEvent(
              stepCancelTarget === "paused" ? "run_paused" : "run_stopped",
              stepCancelTarget === "paused"
                ? `Completed step ${usage.stepsExecuted} and paused execution as requested.`
                : `Completed step ${usage.stepsExecuted} and stopped execution as requested.`
            )
          );
        }
      }

      const cfgCommit = buildConfigCommitFields(activeConfig, run.harness_config);
      const commitRes = await commitRunAdvanceForOwner(this.client, {
        runId,
        ownerId: context.ownerId,
        leaseToken,
        nextStatus: nextStatusAfterStep,
        nextStage: nextStageAfterStep,
        usageCounters: usage as unknown as Record<string, unknown>,
        totalSteps: usage.stepsExecuted,
        totalTokens: usage.totalTokens,
        totalToolCalls: usage.logicalToolCalls,
        markCompleted: markStepTerminal,
        errorInfo: terminalErrorInfo,
        step: {
          action_name: resolvedDecision.toolName,
          action_fingerprint: actionFingerprint,
          status: succeeded ? "completed" : "failed",
          input_payload: resolvedDecision.arguments,
          output_payload: succeeded
            ? ({
                summary: toolOutcome.observation?.summary,
                artifactId: toolOutcome.artifactId ?? null,
              } as Record<string, unknown>)
            : null,
          failure_info: !succeeded && toolResult.error
            ? (toolResult.error as unknown as Record<string, unknown>)
            : null,
        },
        evidence: toolOutcome.evidenceRows,
        events,
        harnessConfig: cfgCommit.harnessConfig,
        harnessConfigVersion: cfgCommit.harnessConfigVersion,
        checkpoint: {
          completed_step_index: usage.stepsExecuted,
          harness_config: cfgCommit.checkpointHarnessConfig,
          task_state: nextTaskState as unknown as Record<string, unknown>,
        },
      });
      committed = true;

      if (stepCancelTarget) {
        const cleared = await clearRunCancellationFlagForOwner(
          this.client,
          context.ownerId,
          runId
        );
        return {
          run: cleared ?? { ...commitRes.run, cancellation_requested: false },
          outcome: stepCancelTarget,
          stepId: commitRes.stepId,
          message:
            toolOutcome.observation?.summary ??
            (stepCancelTarget === "paused"
              ? "Step committed and run paused."
              : "Step committed and run stopped."),
        };
      }

      if (!markStepTerminal && commitRes.run.cancellation_requested) {
        const postStepRace = await this.settlePostCommitCancellationRace({
          ownerId: context.ownerId,
          runId,
          committedRun: commitRes.run,
        });
        if (postStepRace.settled && postStepRace.target) {
          return {
            run: postStepRace.run,
            outcome: postStepRace.target,
            stepId: commitRes.stepId,
            message:
              toolOutcome.observation?.summary ??
              (postStepRace.target === "paused"
                ? "Step committed and run paused."
                : "Step committed and run stopped."),
          };
        }
      }

      return {
        run: commitRes.run,
        outcome: markStepTerminal
          ? (nextStatusAfterStep as AdvanceResult["outcome"])
          : "tool_executed",
        stepId: commitRes.stepId,
        message: toolOutcome.observation?.summary ?? "Tool executed.",
      };
    } catch (error) {
      // Attempt safe failure or pause classification if we still hold a valid lease and haven't committed.
      if (!committed) {
        try {
          if (activeOperationId) {
            await this.resourceGovernor
              .reconcileOperation({
                client: this.client,
                operationId: activeOperationId,
                ownerId: context.ownerId,
                status: "outcome_unknown",
                failureInfo: {
                  code: "INTERRUPTED_OR_ERRORED",
                  message:
                    error instanceof Error
                      ? error.message.slice(0, 200)
                      : "Operation threw before completion.",
                },
              })
              .catch(() => {});
          }

          const hasUsefulWork =
            latestTaskState.generatedArtifactIds.length > 0 ||
            latestTaskState.observations.some((o) => o.status === "completed");
          const evalErr = this.recoveryEngine.evaluateRuntimeError({
            error,
            operationLabel: activeOperationLabel,
            hasRemainingBudget: usage.stepsExecuted < 25 && usage.modelCalls < 30,
            hasUsefulCommittedWork: hasUsefulWork,
            priorRecoveryAttempts: usage.recoveryOperationsUsed ?? 0,
            maxRecoveryAttempts: 5,
          });

          const isRecoverablePause =
            evalErr.decision.targetTerminalStatus === "paused" ||
            evalErr.decision.strategy === "pause_safely" ||
            evalErr.decision.strategy === "wait_provider_backoff" ||
            evalErr.decision.shouldContinue;

          const nextStatusOnError: RunStatus = isRecoverablePause
            ? "paused"
            : hasUsefulWork &&
                (evalErr.decision.category === "BUDGET_EXHAUSTED" ||
                  evalErr.decision.category === "CONTEXT_OVERFLOW")
              ? "partially_completed"
              : "failed";

          const safeMessage =
            error instanceof Error ? error.message.slice(0, 300) : "Orchestrator advance error.";
          const cfgCommit = buildConfigCommitFields(latestConfig, run.harness_config);
          const errCommitRes = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: nextStatusOnError,
            nextStage: nextStatusOnError === "paused" ? "evaluating" : "finalizing",
            usageCounters: {
              ...usage,
              recoveryOperationsUsed: (usage.recoveryOperationsUsed ?? 0) + 1,
            } as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            markCompleted:
              nextStatusOnError === "failed" ||
              nextStatusOnError === "partially_completed",
            errorInfo: isRecoverablePause
              ? null
              : {
                  code: evalErr.decision.category,
                  message: safeMessage,
                },
            events: [
              evalErr.event,
              buildRunEvent(
                nextStatusOnError === "paused"
                  ? "run_paused"
                  : nextStatusOnError === "partially_completed"
                    ? "run_partially_completed"
                    : "run_failed",
                safeMessage
              ),
              buildRunEvent("checkpoint_saved", "Saved recovery error checkpoint."),
            ],
            harnessConfig: cfgCommit.harnessConfig,
            harnessConfigVersion: cfgCommit.harnessConfigVersion,
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: cfgCommit.checkpointHarnessConfig,
              task_state: latestTaskState as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          if (nextStatusOnError === "paused") {
            return {
              run: errCommitRes.run,
              outcome: "paused",
              stepId: null,
              message: safeMessage,
            };
          }
        } catch {
          // Fall through to lease release in finally
        }
      }
      throw error;
    } finally {
      if (!committed) {
        await releaseRunLeaseForOwner(
          this.client,
          context.ownerId,
          runId,
          leaseToken
        );
      }
    }
  }

  /**
   * Bounded recovery after provider output-token exhaustion (CP18/CP19).
   *
   * 1. One compact corrective synthesis request inside the existing budget.
   * 2. Deterministic workbook construction from validated findings/evidence.
   * 3. Honest terminal status from the persisted verification report.
   * Returns null when recovery is not permitted, letting the normal failure
   * path classify the error instead.
   */
  private async recoverFromTruncatedSynthesis(params: {
    error: unknown;
    runId: string;
    ownerId: string;
    definition: AgentDefinition;
    run: RunRecord;
    limits: BudgetLimits;
    usage: UsageCounters;
    taskState: RunTaskState;
    activeConfig: RuntimeHarnessConfig | null;
    evidence: readonly EvidenceRecord[];
    committedSteps: readonly RunStepRecord[];
    leaseToken: string;
    events: readonly PendingRunEvent[];
    abortSignal?: AbortSignal;
  }): Promise<AdvanceResult | null> {
    if (!isOutputTruncationError(params.error)) {
      return null;
    }
    // The deterministic builder in this release supports the scholarship
    // workbook contract only; other formats keep their existing failure path.
    if (params.definition.templateId !== "scholarship-discovery") {
      return null;
    }
    if (!params.definition.enabledTools.includes("generate_spreadsheet")) {
      return null;
    }

    const attemptsUsed = params.taskState.truncationRecoveryAttempts ?? 0;
    const recoverable = summarizeRecoverableEvidence(params.evidence, params.runId);
    const budgetVerdict = this.resourceGovernor.evaluateRunLimits({
      baseLimits: params.limits,
      usage: params.usage,
      plannedModelAttempts: 1,
    });
    const gate = decideTruncationRecovery({
      attemptsUsed,
      hasUsableEvidence: recoverable.usable,
      hasRemainingModelBudget: budgetVerdict.allowed,
      artifactGenerationAuthorized: true,
    });
    if (!gate.allowed) {
      return null;
    }

    const events: PendingRunEvent[] = [...params.events];
    events.push(
      buildRunEvent("model_responded", gate.reason, {
        truncationRecovery: true,
        attemptsUsed,
      })
    );

    let usage: UsageCounters = params.usage;
    let synthesis: Awaited<ReturnType<typeof compactScholarshipSynthesisSchema.parse>> | null = null;
    const operationKey = `${params.runId}-truncation-recovery-${attemptsUsed + 1}`;
    let operationId: string | null = null;

    try {
      const reserve = await this.resourceGovernor.reserveOperation({
        client: this.client,
        request: {
          runId: params.runId,
          ownerId: params.ownerId,
          leaseToken: params.leaseToken,
          stepSequence: usage.stepsExecuted + 1,
          operationKey,
          operationType: "model_decision",
          reserveModelAttempts: 1,
        },
      });
      if (!reserve.reserved) {
        return null;
      }
      operationId = reserve.operation?.id ?? null;

      const request = buildCompactSynthesisRequest({
        userRequest: params.run.user_request,
        evidence: params.evidence,
        runId: params.runId,
      });
      try {
        const response = await this.aiGateway.generateStructured({
          modelId: params.definition.modelConfig.modelId,
          systemInstruction: request.systemInstruction,
          input: request.input,
          schema: compactScholarshipSynthesisSchema,
          schemaName: "compact_scholarship_synthesis",
          temperature: 0.1,
          maxOutputTokens: COMPACT_SYNTHESIS_MAX_OUTPUT_TOKENS,
          timeoutMs: 30_000,
          abortSignal: params.abortSignal,
          retryPolicy: { maxRetries: 0, retryOnInvalidOutput: false },
        });
        usage = addModelUsage(usage, response.usage, response.attemptCount);
        synthesis = response.data;
        if (operationId) {
          await this.resourceGovernor.reconcileOperation({
            client: this.client,
            operationId,
            ownerId: params.ownerId,
            status: "succeeded",
            tokensDelta: (response.usage?.totalTokens ?? 0),
          });
        }
        events.push(
          buildRunEvent(
            "model_responded",
            synthesis.outcome === "candidates"
              ? `Compact synthesis recovered ${synthesis.candidates.length} candidate record(s).`
              : "Compact synthesis reported insufficient verified evidence."
          )
        );
      } catch (compactError) {
        if (operationId) {
          await this.resourceGovernor
            .reconcileOperation({
              client: this.client,
              operationId,
              ownerId: params.ownerId,
              status: "failed",
              failureInfo: {
                code: "COMPACT_SYNTHESIS_FAILED",
                message: "Compact corrective synthesis did not return a usable response.",
              },
            })
            .catch(() => {});
        }
        events.push(
          buildRunEvent(
            "model_responded",
            `Compact corrective synthesis did not produce valid findings (${compactError instanceof Error ? compactError.message.slice(0, 120) : "unknown error"}); continuing with deterministic fallback.`
          )
        );
      }
    } catch {
      return null;
    }

    const profileParse = parseSavedStudentProfile(
      params.definition.knowledgeContext.studentProfile
    );
    const built = buildRecoveredScholarshipWorkbook({
      evidence: params.evidence,
      runId: params.runId,
      profile: profileParse.success ? profileParse.data : null,
      synthesis,
    });

    const toolBudget = checkBudgetForTool(
      params.limits,
      usage,
      "generate_spreadsheet"
    );
    if (!toolBudget.allowed) {
      return null;
    }

    const invocationId = computeRecoveryWorkbookInvocationId(params.runId);
    const toolResult = await this.toolGateway.execute(
      "generate_spreadsheet",
      built.input,
      {
        ownerId: params.ownerId,
        runId: params.runId,
        agentConfig: {
          agentId: params.definition.id,
          enabledTools: params.definition.enabledTools,
          permissions: params.definition.permissions as unknown as Record<string, unknown>,
          instructions: params.definition.instructions,
          knowledgeContext: params.definition.knowledgeContext,
          runSnapshot: {
            id: params.definition.id,
            instructions: params.definition.instructions,
            knowledge_context: params.definition.knowledgeContext,
          },
        },
        currentStage: "executing",
        invocationId,
        idempotencyKey: invocationId,
        abortSignal: params.abortSignal,
      }
    );

    if (toolResult.status !== "success") {
      return null;
    }

    usage = {
      ...usage,
      stepsExecuted: usage.stepsExecuted + 1,
      logicalToolCalls: usage.logicalToolCalls + 1,
      toolAttempts: usage.toolAttempts + toolResult.attemptCount,
      recoveryOperationsUsed: (usage.recoveryOperationsUsed ?? 0) + 1,
    };

    const artifactId =
      toolResult.data && typeof toolResult.data === "object"
        ? ((toolResult.data as Record<string, unknown>).artifactId as string | undefined) ?? null
        : null;

    const nextTaskState: RunTaskState = {
      ...params.taskState,
      truncationRecoveryAttempts: attemptsUsed + 1,
      observations: [
        ...params.taskState.observations,
        {
          stepSequence: usage.stepsExecuted,
          actionName: "generate_spreadsheet",
          status: "completed" as const,
          summary: `Deterministic fallback workbook generated after model output truncation (${built.findingCount} verified finding(s), ${built.recordCount} validated candidate record(s)).`,
          ...(artifactId ? { artifactId } : {}),
        },
      ].slice(-MAX_STORED_OBSERVATIONS),
      generatedArtifactIds: artifactId
        ? [...params.taskState.generatedArtifactIds, artifactId]
        : params.taskState.generatedArtifactIds,
    };

    const artifacts = await this.artifactStorage.listArtifactsForRun(
      params.ownerId,
      params.runId
    );
    const verification = await evaluateCompletionWithVerification({
      ownerId: params.ownerId,
      runId: params.runId,
      definition: params.definition,
      taskState: nextTaskState,
      steps: params.committedSteps,
      evidence: params.evidence,
      artifacts,
      artifactStorage: this.artifactStorage,
      userRequest: params.run.user_request,
      proposedSummary: synthesis?.summary ?? "",
    });
    events.push(...verification.events);

    const terminalStatus: RunStatus = verification.passed
      ? "completed"
      : "partially_completed";
    const summary = buildAuthoritativeTerminalSummary({
      proposedSummary: synthesis?.summary ?? "",
      terminalStatus,
      objectiveEvaluation: verification.genericObjective,
      artifactNames: artifacts.map((artifact) => artifact.file_name),
    });

    const terminalEvents: PendingRunEvent[] = [
      ...events,
      buildRunEvent(
        terminalStatus === "completed" ? "run_completed" : "run_partially_completed",
        summary,
        {
          verificationStatus: verification.report.status,
          counts: verification.report.counts,
          truncationRecovery: true,
        }
      ),
      buildRunEvent("checkpoint_saved", "Saved verified deterministic recovery checkpoint."),
    ];

    const cfgCommit = buildConfigCommitFields(params.activeConfig, params.run.harness_config);
    const commitRes = await commitRunAdvanceForOwner(this.client, {
      runId: params.runId,
      ownerId: params.ownerId,
      leaseToken: params.leaseToken,
      nextStatus: terminalStatus,
      nextStage: "finalizing",
      usageCounters: usage as unknown as Record<string, unknown>,
      totalSteps: usage.stepsExecuted,
      totalTokens: usage.totalTokens,
      totalToolCalls: usage.logicalToolCalls,
      markCompleted: true,
      events: terminalEvents,
      harnessConfig: cfgCommit.harnessConfig,
      harnessConfigVersion: cfgCommit.harnessConfigVersion,
      verificationReport: verification.report as unknown as Record<string, unknown>,
      checkpoint: {
        completed_step_index: usage.stepsExecuted,
        harness_config: cfgCommit.checkpointHarnessConfig,
        task_state: nextTaskState as unknown as Record<string, unknown>,
      },
    });

    return {
      run: commitRes.run,
      outcome: terminalStatus,
      stepId: commitRes.stepId,
      message: summary,
    };
  }
}

export function createDefaultOrchestrator(
  deps?: CoreAgentOrchestratorDeps
): CoreAgentOrchestrator {
  return new CoreAgentOrchestrator(deps);
}
