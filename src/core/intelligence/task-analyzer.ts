import "server-only";
import { taskAnalysisSchema } from "@/core/harness/schemas";
import type { AgentDefinition, TaskAnalysis } from "@/core/harness/types";
import type { AIGateway } from "@/providers/gateway";
import type { AIUsageMetadata } from "@/providers/types";

export interface AnalyzeTaskResult {
  analysis: TaskAnalysis;
  usage: AIUsageMetadata | null;
  attemptCount: number;
}

export async function analyzeTask(params: {
  aiGateway: AIGateway;
  definition: AgentDefinition;
  userRequest: string;
  abortSignal?: AbortSignal;
}): Promise<AnalyzeTaskResult> {
  const { aiGateway, definition, userRequest, abortSignal } = params;

  const response = await aiGateway.generateStructured({
    modelId: definition.modelConfig.modelId,
    systemInstruction: [
      "You are the Task Analyzer for a generic AI Agent Studio.",
      "Analyze the user request against the agent definition and return a strict JSON analysis.",
      "Do not invent missing facts or assume unprovided user preferences.",
      "Only list tools from the agent's enabledTools list.",
    ].join(" "),
    input: JSON.stringify({
      agentName: definition.name,
      agentDescription: definition.description,
      agentInstructions: definition.instructions.slice(0, 3000),
      hasKnowledgeContext: Object.keys(definition.knowledgeContext).length > 0,
      enabledTools: definition.enabledTools,
      expectedDeliverable: definition.outputFormat.type,
      configuredSuccessCriteria: definition.successCriteria,
      userRequest,
    }),
    schema: taskAnalysisSchema,
    schemaName: "task_analysis",
    temperature: 0.1,
    maxOutputTokens: 700,
    timeoutMs: 40_000,
    abortSignal,
    retryPolicy: { maxRetries: 1, retryOnInvalidOutput: true },
  });

  // Enforce that applicableTools cannot include tools the agent is not allowed to use.
  const allowedSet = new Set(definition.enabledTools);
  const filteredTools = response.data.applicableTools.filter((toolId) =>
    allowedSet.has(toolId)
  );

  return {
    analysis: {
      ...response.data,
      applicableTools: filteredTools,
      expectedDeliverable: definition.outputFormat.type,
    },
    usage: response.usage,
    attemptCount: response.attemptCount,
  };
}
