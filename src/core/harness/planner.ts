import "server-only";
import { agentPlanSchema } from "@/core/harness/schemas";
import type {
  AgentDefinition,
  AgentPlan,
  TaskAnalysis,
} from "@/core/harness/types";
import type { AIGateway } from "@/providers/gateway";
import type { AIUsageMetadata } from "@/providers/types";

export interface GeneratePlanResult {
  plan: AgentPlan;
  usage: AIUsageMetadata | null;
  attemptCount: number;
}

export async function generateExecutionPlan(params: {
  aiGateway: AIGateway;
  definition: AgentDefinition;
  analysis: TaskAnalysis;
  userRequest: string;
  availableToolNames: string[];
  abortSignal?: AbortSignal;
}): Promise<GeneratePlanResult> {
  const {
    aiGateway,
    definition,
    analysis,
    userRequest,
    availableToolNames,
    abortSignal,
  } = params;

  const response = await aiGateway.generateStructured({
    modelId: definition.modelConfig.modelId,
    systemInstruction: [
      "You are the internal Automatic Planner for a generic AI agent.",
      "Produce a concise, actionable, step-by-step execution plan in strict JSON.",
      "Use only tools listed in availableToolNames.",
      "Keep steps focused on achieving the user objective and producing the expected deliverable.",
    ].join(" "),
    input: JSON.stringify({
      objective: analysis.objective,
      userRequest,
      requiredOutcome: analysis.requiredOutcome,
      expectedDeliverable: definition.outputFormat.type,
      availableToolNames,
      agentInstructions: definition.instructions.slice(0, 3000),
      successCriteria:
        definition.successCriteria.length > 0
          ? definition.successCriteria
          : analysis.derivedSuccessCriteria,
    }),
    schema: agentPlanSchema,
    schemaName: "execution_plan",
    temperature: 0.1,
    maxOutputTokens: 800,
    timeoutMs: 40_000,
    abortSignal,
    retryPolicy: { maxRetries: 1, retryOnInvalidOutput: true },
  });

  const allowedSet = new Set(availableToolNames);
  const sanitizedSteps = response.data.steps.map((step) => ({
    ...step,
    expectedTools: step.expectedTools.filter((t) => allowedSet.has(t)),
  }));

  return {
    plan: {
      objective: response.data.objective,
      steps: sanitizedSteps,
    },
    usage: response.usage,
    attemptCount: response.attemptCount,
  };
}
