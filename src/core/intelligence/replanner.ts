import { agentPlanSchema } from "@/core/harness/schemas";
import type {
  AgentDefinition,
  AgentPlan,
  BudgetLimits,
  PlanStep,
  RunTaskState,
  UsageCounters,
} from "@/core/harness/types";
import { checkBudgetForNextStep } from "@/core/resources/basic-budget";
import type { AIGateway } from "@/providers/gateway";
import type { AIUsageMetadata } from "@/providers/types";

export interface ReplanResult {
  revisedPlan: AgentPlan;
  usedModel: boolean;
  usage: AIUsageMetadata | null;
  attemptCount: number;
  summary: string;
}

/**
 * Revises an existing execution plan deterministically when possible, falling back
 * to bounded model-assisted replanning only when useful and within budget.
 */
export async function replanExecution(params: {
  aiGateway?: AIGateway;
  definition: AgentDefinition;
  userRequest: string;
  currentPlan: AgentPlan;
  taskState: RunTaskState;
  availableToolNames: string[];
  reason: string;
  blockedActionName?: string;
  limits: BudgetLimits;
  usage: UsageCounters;
  abortSignal?: AbortSignal;
}): Promise<ReplanResult> {
  const {
    aiGateway,
    definition,
    userRequest,
    currentPlan,
    taskState,
    availableToolNames,
    reason,
    blockedActionName,
    limits,
    usage,
    abortSignal,
  } = params;

  const allowedSet = new Set(availableToolNames);
  const completedTools = new Set(
    taskState.observations
      .filter((o) => o.status === "completed")
      .map((o) => o.actionName)
  );

  // Preserve completed steps that still fit permitted tools
  const completedSteps: PlanStep[] = [];
  const remainingSteps: PlanStep[] = [];
  for (const step of currentPlan.steps) {
    const hasCompletedTool = step.expectedTools.some((t) => completedTools.has(t));
    const filteredExpected = step.expectedTools.filter((t) => allowedSet.has(t));
    if (hasCompletedTool) {
      completedSteps.push({
        id: step.id,
        title: step.title,
        expectedTools: filteredExpected,
      });
    } else if (
      !blockedActionName ||
      !step.expectedTools.every((t) => t === blockedActionName)
    ) {
      remainingSteps.push({
        id: step.id,
        title: step.title,
        expectedTools: filteredExpected,
      });
    }
  }

  // Deterministic recovery path when blocked action simply shifts to an alternative permitted tool
  const deliverableTool =
    definition.outputFormat.type === "spreadsheet"
      ? "generate_spreadsheet"
      : "generate_report";

  // Completion rejection already supplies server-verified gaps. Rewording a plan
  // through another model call cannot repair those gaps. Use the existing plan
  // contract to request one bounded corrective action instead.
  if (taskState.lastCompletionRejectionReason && taskState.latestVerificationReport) {
    const serializedIssues = JSON.stringify(taskState.latestVerificationReport.issues ?? []);
    const needsResearch = /SOURCE|QUANTITY|MATCHES|DEADLINE|CLAIM|EVIDENCE/i.test(serializedIssues);
    const correctiveTools: string[] = [];
    if (needsResearch && allowedSet.has("web_search") && usage.searchesUsed < limits.maxSearches) correctiveTools.push("web_search");
    if (needsResearch && allowedSet.has("read_webpage") && usage.webpageReadsUsed < limits.maxWebpageReads) correctiveTools.push("read_webpage");
    if (allowedSet.has(deliverableTool)) correctiveTools.push(deliverableTool);
    return {
      revisedPlan: agentPlanSchema.parse({ objective: userRequest,
        steps: [{ id: "completion_correction", title: `Resolve mandatory verification gaps: ${reason}`.slice(0, 200), expectedTools: correctiveTools }] }),
      usedModel: false, usage: null, attemptCount: 0,
      summary: "Revised remaining work directly from the server verification gaps; reassess only after corrective evidence or artifact work.",
    };
  }

  const canUseDeterministicRecovery =
    remainingSteps.length > 0 ||
    (blockedActionName === "web_search" &&
      (allowedSet.has("read_webpage") || allowedSet.has(deliverableTool)));

  if (canUseDeterministicRecovery && remainingSteps.length > 0 && !aiGateway) {
    const revisedPlan = agentPlanSchema.parse({
      objective: currentPlan.objective,
      steps: [...completedSteps, ...remainingSteps].slice(0, 10),
    });
    return {
      revisedPlan,
      usedModel: false,
      usage: null,
      attemptCount: 0,
      summary: `Deterministically revised remaining ${remainingSteps.length} step(s): ${reason}`,
    };
  }

  if (
    aiGateway &&
    checkBudgetForNextStep(limits, usage).allowed &&
    limits.maxModelCalls - usage.modelCalls >= 2
  ) {
    try {
      const response = await aiGateway.generateStructured({
        modelId: definition.modelConfig.modelId,
        systemInstruction: [
          "You are the Adaptive Replanner for a bounded execution harness.",
          "Revise ONLY the unfinished execution steps to recover from blockers without repeating blocked actions.",
          "Preserve the original objective and only reference tools in availableToolNames.",
          "NEVER weaken mandatory result quantities, source verification requirements, output formats, or eligibility criteria from originalObjective or successCriteria.",
        ].join(" "),
        input: JSON.stringify({
          originalObjective: userRequest,
          planObjective: currentPlan.objective,
          completedSteps,
          previousRemainingSteps: remainingSteps,
          failureSummaries: taskState.observations
            .filter((o) => o.status === "failed")
            .slice(-4)
            .map((o) => `${o.actionName}: ${o.summary}`),
          blockedActionName: blockedActionName ?? null,
          reason,
          availableToolNames,
          successCriteria: definition.successCriteria,
        }),
        schema: agentPlanSchema,
        schemaName: "revised_execution_plan",
        temperature: 0.1,
        maxOutputTokens: 700,
        timeoutMs: 30_000,
        abortSignal,
        retryPolicy: { maxRetries: 1, retryOnInvalidOutput: true },
      });

      const merged = [
        ...completedSteps,
        ...response.data.steps
          .filter(
            (s) => !completedSteps.some((c) => c.title.toLowerCase() === s.title.toLowerCase())
          )
          .map((s, idx) => ({
            id: `replan_step_${completedSteps.length + idx + 1}`,
            title: s.title,
            expectedTools: s.expectedTools.filter((t) => allowedSet.has(t)),
          })),
      ].slice(0, 10);

      const revisedPlan = agentPlanSchema.parse({
        objective: currentPlan.objective,
        steps:
          merged.length > 0
            ? merged
            : [
                {
                  id: "replan_fallback_1",
                  title: "Complete deliverable with verified findings",
                  expectedTools: allowedSet.has(deliverableTool)
                    ? [deliverableTool]
                    : availableToolNames.slice(0, 1),
                },
              ],
      });

      return {
        revisedPlan,
        usedModel: true,
        usage: response.usage,
        attemptCount: response.attemptCount,
        summary: `Revised execution plan via bounded model replan (${revisedPlan.steps.length} steps).`,
      };
    } catch {
      // Fall back cleanly to deterministic recovery plan below
    }
  }

  const fallbackSteps: PlanStep[] =
    remainingSteps.length > 0
      ? remainingSteps
      : [
          {
            id: `replan_det_${completedSteps.length + 1}`,
            title: "Complete remaining objective with permitted tools",
            expectedTools: allowedSet.has(deliverableTool)
              ? [deliverableTool]
              : availableToolNames.slice(0, 2),
          },
        ];

  const revisedPlan = agentPlanSchema.parse({
    objective: currentPlan.objective,
    steps: [...completedSteps, ...fallbackSteps].slice(0, 10),
  });

  return {
    revisedPlan,
    usedModel: false,
    usage: null,
    attemptCount: 0,
    summary: `Applied deterministic fallback replan after: ${reason}`,
  };
}
