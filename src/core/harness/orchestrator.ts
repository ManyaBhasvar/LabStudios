import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { getAgentForOwner } from "@/lib/database/agents";
import { getLatestCheckpointForOwner } from "@/lib/database/checkpoints";
import { DatabaseError } from "@/lib/database/errors";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import {
  acquireRunLeaseForOwner,
  appendCheckpointForOwner,
  appendRunEventForOwner,
  commitRunAdvanceForOwner,
  createRunForOwner,
  getRunForOwner,
  releaseRunLeaseForOwner,
  requestRunCancellationForOwner,
} from "@/lib/database/runs";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { evaluateBasicCompletion } from "@/core/harness/completion";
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
  AuthorizedExecutionContext,
  ExecutionStage,
  RunTaskState,
  StartRunInput,
  UsageCounters,
} from "@/core/harness/types";
import { analyzeTask } from "@/core/intelligence/task-analyzer";
import {
  checkBudgetForNextStep,
  clampBudgetLimits,
  createInitialUsageCounters,
  parseUsageCounters,
} from "@/core/resources/basic-budget";
import { buildRunEvent, type PendingRunEvent } from "@/core/telemetry/events";
import { AIGateway, createDefaultAIGateway } from "@/providers/gateway";
import {
  agentDecisionSchema,
  type AgentDecision,
  zodSchemaToProviderJsonSchema,
} from "@/providers/schemas";
import type { AIUsageMetadata } from "@/providers/types";
import { ToolGateway } from "@/tools/gateway";
import { createDefaultToolGateway } from "@/tools/index";
import type { RunRecord, RunStatus } from "@/types/run";

const MAX_STORED_OBSERVATIONS = 20;

export interface CoreAgentOrchestratorDeps {
  supabaseClient?: SupabaseClient;
  aiGateway?: AIGateway;
  toolGateway?: ToolGateway;
  artifactStorage?: PrivateArtifactStorageService;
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
  };
}

function addModelUsage(
  usage: UsageCounters,
  modelUsage: AIUsageMetadata | null,
  attemptCount: number
): UsageCounters {
  return {
    ...usage,
    modelCalls: usage.modelCalls + 1,
    modelAttempts: usage.modelAttempts + attemptCount,
    inputTokens: usage.inputTokens + (modelUsage?.inputTokens ?? 0),
    outputTokens: usage.outputTokens + (modelUsage?.outputTokens ?? 0),
    totalTokens: usage.totalTokens + (modelUsage?.totalTokens ?? 0),
  };
}

export class CoreAgentOrchestrator implements AgentOrchestrator {
  private readonly client: SupabaseClient;
  private readonly aiGateway: AIGateway;
  private readonly toolGateway: ToolGateway;
  private readonly artifactStorage: PrivateArtifactStorageService;

  constructor(deps: CoreAgentOrchestratorDeps = {}) {
    this.client = deps.supabaseClient ?? createServerSupabaseClient();
    this.aiGateway = deps.aiGateway ?? createDefaultAIGateway();
    this.toolGateway = deps.toolGateway ?? createDefaultToolGateway();
    this.artifactStorage =
      deps.artifactStorage ?? new PrivateArtifactStorageService(this.client);
  }

  async startRun(input: StartRunInput): Promise<RunRecord> {
    const parsedInput = startRunInputSchema.parse(input);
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
    const initialUsage = createInitialUsageCounters();
    const run = await createRunForOwner(this.client, parsedInput.ownerId, {
      agent_id: agent.id,
      user_request: parsedInput.userRequest,
      harness_config: {
        version: 1,
        executionMode: "automatic",
        outputFormat: definition.outputFormat.type,
      },
      harness_config_version: 1,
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

    await appendCheckpointForOwner(this.client, parsedInput.ownerId, {
      run_id: run.id,
      checkpoint_sequence: 1,
      completed_step_index: 0,
      execution_state: "pending",
      harness_config: run.harness_config,
      task_state: createInitialTaskState() as unknown as Record<string, unknown>,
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

      const usage = parseUsageCounters(lease.run.usage_counters);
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
    let usage = parseUsageCounters(run.usage_counters);

    try {
      const definition = parseAgentDefinitionFromRecord(
        run.agent_definition_snapshot,
        context.ownerId
      );
      const limits = clampBudgetLimits(definition.resourceConfig);
      const latestCheckpoint = await getLatestCheckpointForOwner(
        this.client,
        context.ownerId,
        runId
      );
      const taskState = parseTaskState(latestCheckpoint?.task_state);
      latestTaskState = taskState;

      // 1. Stop immediately if cancellation was requested or caller aborted.
      if (run.cancellation_requested || context.abortSignal?.aborted) {
        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "stopped",
          nextStage: "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: true,
          events: [
            buildRunEvent("run_stopped", "Run stopped due to cancellation."),
            buildRunEvent("checkpoint_saved", "Final stopped checkpoint saved."),
          ],
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: run.harness_config,
            task_state: taskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: res.run,
          outcome: "stopped",
          stepId: null,
          message: "Run stopped due to cancellation.",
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

      // 3. Check deterministic budget before starting work.
      const preBudget = checkBudgetForNextStep(limits, usage);
      if (!preBudget.allowed) {
        const hasUsefulWork =
          taskState.generatedArtifactIds.length > 0 ||
          taskState.observations.some((o) => o.status === "completed");
        const terminalStatus: RunStatus = hasUsefulWork
          ? "partially_completed"
          : "failed";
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
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: run.harness_config,
            task_state: taskState as unknown as Record<string, unknown>,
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
      if (!taskState.plan) {
        const events: PendingRunEvent[] = [
          buildRunEvent("analysis_started", "Analyzing user request and agent capabilities."),
        ];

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
          const stoppedRes = await commitRunAdvanceForOwner(this.client, {
            runId,
            ownerId: context.ownerId,
            leaseToken,
            nextStatus: "stopped",
            nextStage: "finalizing",
            usageCounters: usage as unknown as Record<string, unknown>,
            totalSteps: usage.stepsExecuted,
            totalTokens: usage.totalTokens,
            totalToolCalls: usage.logicalToolCalls,
            markCompleted: true,
            events: [
              ...events,
              buildRunEvent("run_stopped", "Run stopped during planning."),
            ],
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: run.harness_config,
              task_state: {
                ...taskState,
                analysis: analysisRes.analysis,
              } as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          return {
            run: stoppedRes.run,
            outcome: "stopped",
            stepId: null,
            message: "Run stopped due to cancellation.",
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

        const plannedState: RunTaskState = {
          ...taskState,
          analysis: analysisRes.analysis,
          plan: planRes.plan,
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

        const plannedCommit = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "running",
          nextStage: "executing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          events,
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: run.harness_config,
            task_state: plannedState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: plannedCommit.run,
          outcome: "planned",
          stepId: null,
          message: "Execution plan created.",
        };
      }

      // 5. Execution step: request one structured decision from AI Gateway.
      const currentStage: ExecutionStage = "executing";
      const toolDescriptors = this.toolGateway
        .getRegistry()
        .listMetadata(definition.enabledTools);

      const { systemInstruction, userPrompt } = buildExecutionContextPrompt({
        definition,
        userRequest: run.user_request,
        currentStage,
        taskState,
        limits,
        usage,
        toolDescriptors,
      });

      const events: PendingRunEvent[] = [
        buildRunEvent("model_requested", "Requesting next structured decision.", {
          stage: currentStage,
          stepIndex: usage.stepsExecuted + 1,
        }),
      ];

      const decisionResponse = await this.aiGateway.generateStructured<AgentDecision>({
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

      usage = addModelUsage(
        usage,
        decisionResponse.usage,
        decisionResponse.attemptCount
      );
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
        const stoppedRes = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "stopped",
          nextStage: "finalizing",
          usageCounters: usage as unknown as Record<string, unknown>,
          totalSteps: usage.stepsExecuted,
          totalTokens: usage.totalTokens,
          totalToolCalls: usage.logicalToolCalls,
          markCompleted: true,
          events: [
            ...events,
            buildRunEvent(
              "run_stopped",
              "Run stopped before dispatching proposed action."
            ),
          ],
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: run.harness_config,
            task_state: taskState as unknown as Record<string, unknown>,
          },
        });
        committed = true;
        return {
          run: stoppedRes.run,
          outcome: "stopped",
          stepId: null,
          message: "Run stopped prior to tool execution.",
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

      // 6B. Handle finish (proposed completion -> Completion Gate)
      if (decision.type === "finish") {
        const [steps, artifacts] = await Promise.all([
          listRunStepsForOwner(this.client, context.ownerId, runId),
          this.artifactStorage.listArtifactsForRun(context.ownerId, runId),
        ]);

        const completion = evaluateBasicCompletion({
          definition,
          taskState,
          artifacts,
          steps,
        });

        if (completion.passed) {
          events.push(
            buildRunEvent("run_completed", decision.summary, {
              verifiedCriteria: completion.verifiedCriteria,
              unverifiedCriteria: completion.unverifiedCriteria,
            }),
            buildRunEvent("checkpoint_saved", "Final completed checkpoint saved.")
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
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: run.harness_config,
              task_state: {
                ...taskState,
                lastCompletionRejectionReason: null,
              } as unknown as Record<string, unknown>,
            },
          });
          committed = true;
          return {
            run: res.run,
            outcome: "completed",
            stepId: null,
            message: decision.summary,
          };
        }

        // False or premature completion claim rejected -> record and continue within budget.
        usage = {
          ...usage,
          stepsExecuted: usage.stepsExecuted + 1,
        };
        const rejectionReason = completion.reasons.join(" ");
        const nextTaskState: RunTaskState = {
          ...taskState,
          lastCompletionRejectionReason: rejectionReason,
        };
        events.push(
          buildRunEvent(
            "completion_rejected",
            `Proposed completion rejected: ${rejectionReason}`,
            { reasons: completion.reasons }
          ),
          buildRunEvent("checkpoint_saved", "Saved checkpoint after completion rejection.")
        );

        const res = await commitRunAdvanceForOwner(this.client, {
          runId,
          ownerId: context.ownerId,
          leaseToken,
          nextStatus: "running",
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
          checkBudgetForNextStep(limits, usage).allowed
        ) {
          try {
            zodSchemaToProviderJsonSchema(
              targetTool.inputSchema,
              definition.modelConfig.provider,
              `tool-args-check-${targetTool.id}`
            );
            const structuredArgsResponse =
              await this.aiGateway.generateStructured({
                modelId: definition.modelConfig.modelId,
                systemInstruction:
                  "Format strict JSON arguments matching the target tool's schema exactly using only verified facts from context and previous tool observations. Never invent URLs or facts.",
                input: JSON.stringify({
                  toolId: targetTool.id,
                  toolDescription: targetTool.description,
                  userRequest: run.user_request,
                  proposedSummary: decision.summary,
                  draftArguments: decision.arguments,
                  recentObservations: taskState.observations.slice(-6),
                }),
                schema: targetTool.inputSchema,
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

      const toolOutcome = await handleCallToolDecision({
        decision: resolvedDecision,
        ownerId: context.ownerId,
        runId,
        stepSequence: nextStepSeq,
        definition,
        currentStage,
        limits,
        usage,
        toolGateway: this.toolGateway,
        abortSignal: context.abortSignal,
      });

      if (toolOutcome.kind === "budget_exceeded") {
        const hasUsefulWork =
          taskState.generatedArtifactIds.length > 0 ||
          taskState.observations.some((o) => o.status === "completed");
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
          checkpoint: {
            completed_step_index: usage.stepsExecuted,
            harness_config: run.harness_config,
            task_state: taskState as unknown as Record<string, unknown>,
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
          ...taskState,
          pendingApproval: {
            toolId: decision.toolName,
            targetResource: String(
              decision.arguments.artifactId ?? "protected_resource"
            ),
            summary: decision.summary,
            requestedAt: new Date().toISOString(),
          },
          observations: toolOutcome.observation
            ? [...taskState.observations, toolOutcome.observation].slice(
                -MAX_STORED_OBSERVATIONS
              )
            : taskState.observations,
        };
        events.push(
          buildRunEvent(
            "approval_required",
            `Blocked protected action "${decision.toolName}" awaiting explicit approval.`,
            { toolName: decision.toolName }
          ),
          buildRunEvent("checkpoint_saved", "Saved awaiting_approval checkpoint.")
        );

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
            action_fingerprint: `${decision.toolName}:${nextStepSeq}`,
            status: "skipped",
            input_payload: decision.arguments,
            output_payload: null,
            failure_info: {
              code: "APPROVAL_REQUIRED",
              message: "Destructive action requires explicit human approval.",
            },
          },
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
          outcome: "awaiting_approval",
          stepId: res.stepId,
          message: "Protected action requires human approval.",
        };
      }

      // Executed via ToolGateway
      const toolResult = toolOutcome.toolResult!;
      const succeeded = toolResult.status === "success";
      usage = {
        ...usage,
        stepsExecuted: usage.stepsExecuted + 1,
        logicalToolCalls: usage.logicalToolCalls + 1,
        toolAttempts: usage.toolAttempts + toolResult.attemptCount,
        searchesUsed:
          usage.searchesUsed + (decision.toolName === "web_search" ? 1 : 0),
        webpageReadsUsed:
          usage.webpageReadsUsed + (decision.toolName === "read_webpage" ? 1 : 0),
        cumulativeToolDurationMs:
          usage.cumulativeToolDurationMs + toolResult.durationMs,
      };

      const nextArtifacts = toolOutcome.artifactId
        ? Array.from(
            new Set([...taskState.generatedArtifactIds, toolOutcome.artifactId])
          )
        : taskState.generatedArtifactIds;

      const nextTaskState: RunTaskState = {
        ...taskState,
        generatedArtifactIds: nextArtifacts,
        lastCompletionRejectionReason: succeeded
          ? null
          : taskState.lastCompletionRejectionReason,
        observations: toolOutcome.observation
          ? [...taskState.observations, toolOutcome.observation].slice(
              -MAX_STORED_OBSERVATIONS
            )
          : taskState.observations,
      };

      if (succeeded) {
        events.push(
          buildRunEvent(
            "tool_completed",
            toolOutcome.observation?.summary ?? `Tool "${decision.toolName}" completed.`,
            {
              toolName: decision.toolName,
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
            toolOutcome.observation?.summary ?? `Tool "${decision.toolName}" failed.`,
            {
              toolName: decision.toolName,
              errorCode: toolResult.error?.code ?? "UNKNOWN_TOOL_ERROR",
              durationMs: toolResult.durationMs,
              attemptCount: toolResult.attemptCount,
            }
          )
        );
      }

      if (toolOutcome.evidenceRows.length > 0) {
        events.push(
          buildRunEvent(
            "evidence_recorded",
            `Recorded ${toolOutcome.evidenceRows.length} observation reference(s) from "${decision.toolName}".`,
            {
              count: toolOutcome.evidenceRows.length,
              toolName: decision.toolName,
            }
          )
        );
      }

      events.push(
        buildRunEvent("checkpoint_saved", `Saved checkpoint at step ${usage.stepsExecuted}.`)
      );

      const commitRes = await commitRunAdvanceForOwner(this.client, {
        runId,
        ownerId: context.ownerId,
        leaseToken,
        nextStatus: "running",
        nextStage: "executing",
        usageCounters: usage as unknown as Record<string, unknown>,
        totalSteps: usage.stepsExecuted,
        totalTokens: usage.totalTokens,
        totalToolCalls: usage.logicalToolCalls,
        step: {
          action_name: resolvedDecision.toolName,
          action_fingerprint: `${resolvedDecision.toolName}:${nextStepSeq}`,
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
        checkpoint: {
          completed_step_index: usage.stepsExecuted,
          harness_config: run.harness_config,
          task_state: nextTaskState as unknown as Record<string, unknown>,
        },
      });
      committed = true;

      return {
        run: commitRes.run,
        outcome: "tool_executed",
        stepId: commitRes.stepId,
        message: toolOutcome.observation?.summary ?? "Tool executed.",
      };
    } catch (error) {
      // Attempt safe failure transition if we still hold a valid lease and haven't committed.
      if (!committed) {
        try {
          const safeMessage =
            error instanceof Error ? error.message.slice(0, 300) : "Orchestrator advance error.";
          await commitRunAdvanceForOwner(this.client, {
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
            errorInfo: { code: "ORCHESTRATOR_ERROR", message: safeMessage },
            events: [
              buildRunEvent("run_failed", safeMessage),
              buildRunEvent("checkpoint_saved", "Saved failure checkpoint."),
            ],
            checkpoint: {
              completed_step_index: usage.stepsExecuted,
              harness_config: run.harness_config,
              task_state: latestTaskState as unknown as Record<string, unknown>,
            },
          });
          committed = true;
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
}

export function createDefaultOrchestrator(
  deps?: CoreAgentOrchestratorDeps
): CoreAgentOrchestrator {
  return new CoreAgentOrchestrator(deps);
}
