import { z } from "zod";
import { modelIdSchema } from "@/providers/schemas";
import type { AgentDefinition, BudgetLimits } from "@/core/harness/types";
import type { AgentRecord } from "@/types/agent";

/**
 * Single authoritative contract for the full user objective.
 * The composer, run API, task analysis and plans must all accept the same
 * range so an accepted objective can never fail later on a shorter limit.
 * Display summaries have their own separate bounds.
 */
export const MAX_OBJECTIVE_CHARS = 4000;

/** Short model-authored summaries are bounded separately from the objective. */
export const MAX_SUMMARY_CHARS = 500;

export const HARD_BUDGET_LIMITS: BudgetLimits = {
  maxSteps: 25,
  maxSearches: 12,
  maxWebpageReads: 10,
  maxToolExecutionMs: 180_000,
  maxModelCalls: 30,
};

export const SUPPORTED_AUTONOMOUS_TOOLS = [
  "web_search",
  "read_webpage",
  "read_knowledge",
  "generate_spreadsheet",
  "generate_report",
] as const;

export const KNOWN_TOOL_IDS = [
  ...SUPPORTED_AUTONOMOUS_TOOLS,
  "delete_artifact",
] as const;

export const agentModelConfigSchema = z
  .object({
    provider: z.literal("gemini").default("gemini"),
    modelId: modelIdSchema.optional(),
    temperature: z.number().min(0).max(1.5).optional(),
    maxOutputTokens: z.number().int().min(64).max(8192).optional(),
  })
  .strict();

export const agentOutputFormatSchema = z
  .object({
    type: z.enum(["spreadsheet", "markdown"]).default("markdown"),
  })
  .strict();

export const agentPermissionConfigSchema = z
  .object({
    allowDestructiveActions: z.literal(false).default(false),
  })
  .strict();

export const budgetLimitsSchema = z
  .object({
    maxSteps: z
      .number()
      .int()
      .min(1)
      .max(HARD_BUDGET_LIMITS.maxSteps)
      .default(HARD_BUDGET_LIMITS.maxSteps),
    maxSearches: z
      .number()
      .int()
      .min(0)
      .max(HARD_BUDGET_LIMITS.maxSearches)
      .default(HARD_BUDGET_LIMITS.maxSearches),
    maxWebpageReads: z
      .number()
      .int()
      .min(0)
      .max(HARD_BUDGET_LIMITS.maxWebpageReads)
      .default(HARD_BUDGET_LIMITS.maxWebpageReads),
    maxToolExecutionMs: z
      .number()
      .int()
      .min(1000)
      .max(HARD_BUDGET_LIMITS.maxToolExecutionMs)
      .default(HARD_BUDGET_LIMITS.maxToolExecutionMs),
    maxModelCalls: z
      .number()
      .int()
      .min(1)
      .max(HARD_BUDGET_LIMITS.maxModelCalls)
      .default(HARD_BUDGET_LIMITS.maxModelCalls),
  })
  .strict();

export const agentDefinitionSchema = z
  .object({
    id: z.string().uuid(),
    ownerId: z.string().uuid(),
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(""),
    instructions: z.string().max(12_000).default(""),
    knowledgeContext: z.record(z.string(), z.unknown()).default({}),
    modelConfig: agentModelConfigSchema.default({ provider: "gemini" }),
    enabledTools: z
      .array(z.string().trim().min(1))
      .max(10)
      .refine(
        (tools) =>
          tools.every((tool) =>
            (KNOWN_TOOL_IDS as readonly string[]).includes(tool)
          ),
        "enabledTools contains an unknown tool identifier."
      ),
    enabledSkills: z.array(z.string().trim().min(1)).max(20).default([]),
    outputFormat: agentOutputFormatSchema.default({ type: "markdown" }),
    successCriteria: z.array(z.string().trim().min(1).max(400)).max(20).default([]),
    permissions: agentPermissionConfigSchema.default({
      allowDestructiveActions: false,
    }),
    resourceConfig: budgetLimitsSchema.default(HARD_BUDGET_LIMITS),
    templateId: z.string().trim().max(120).nullable().optional(),
    definitionVersion: z.number().int().min(1).default(1),
  })
  .strict();

export function parseAgentDefinitionFromRecord(
  record: AgentRecord | Record<string, unknown>,
  expectedOwnerId: string
): AgentDefinition {
  const raw = record as Record<string, unknown>;
  const rawOwner =
    typeof raw.owner_id === "string" ? raw.owner_id : expectedOwnerId;

  if (rawOwner !== expectedOwnerId) {
    throw new Error("Agent ownership mismatch during definition validation.");
  }

  return agentDefinitionSchema.parse({
    id: raw.id,
    ownerId: rawOwner,
    name: raw.name,
    description: raw.description ?? "",
    instructions: raw.instructions ?? "",
    knowledgeContext: raw.knowledge_context ?? {},
    modelConfig: raw.model_config ?? { provider: "gemini" },
    enabledTools: raw.enabled_tools ?? [],
    enabledSkills: raw.enabled_skills ?? [],
    outputFormat: raw.output_format ?? { type: "markdown" },
    successCriteria: raw.success_criteria ?? [],
    permissions: raw.permissions ?? { allowDestructiveActions: false },
    resourceConfig: raw.resource_config ?? HARD_BUDGET_LIMITS,
    templateId:
      typeof raw.template_id === "string"
        ? raw.template_id
        : typeof raw.templateId === "string"
          ? raw.templateId
          : null,
    definitionVersion: raw.definition_version ?? 1,
  });
}

export const startRunInputSchema = z
  .object({
    ownerId: z.string().uuid(),
    agentId: z.string().uuid(),
    userRequest: z.string().trim().min(2).max(MAX_OBJECTIVE_CHARS),
  })
  .strict();

export const taskAnalysisSchema = z
  .object({
    objective: z.string().trim().min(1).max(MAX_OBJECTIVE_CHARS),
    requiredOutcome: z.string().trim().min(1).max(MAX_OBJECTIVE_CHARS),
    relevantContextSummary: z.string().trim().min(1).max(1000),
    missingInformation: z.array(z.string().trim().min(1).max(300)).max(10),
    applicableTools: z.array(z.string().trim().min(1).max(100)).max(10),
    expectedDeliverable: z.enum(["spreadsheet", "markdown"]),
    derivedSuccessCriteria: z.array(z.string().trim().min(1).max(300)).max(10),
  })
  .strict();

export const planStepSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    title: z.string().trim().min(1).max(200),
    expectedTools: z.array(z.string().trim().min(1).max(100)).max(5),
  })
  .strict();

export const agentPlanSchema = z
  .object({
    objective: z.string().trim().min(1).max(MAX_OBJECTIVE_CHARS),
    steps: z.array(planStepSchema).min(1).max(10),
  })
  .strict();
