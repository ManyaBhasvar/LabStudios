import { HARD_BUDGET_LIMITS } from "@/core/harness/schemas";
import type { BudgetLimits } from "@/core/harness/types";
import { SCHOLARSHIP_DISCOVERY_INSTRUCTIONS } from "@/templates/scholarship-discovery/instructions";
import {
  SAMPLE_DEMO_STUDENT_PROFILE,
  type StudentProfileInput,
  formatStudentProfileKnowledge,
  studentProfileSchema,
} from "@/templates/scholarship-discovery/profile-schema";
import { SCHOLARSHIP_DISCOVERY_SUCCESS_CRITERIA } from "@/templates/scholarship-discovery/success-criteria";
import type { CreateAgentInput } from "@/types/agent";

export const SCHOLARSHIP_DISCOVERY_TEMPLATE_ID = "scholarship-discovery" as const;

export function resolveConfiguredGeminiModelId(): string {
  const configured = process.env.GEMINI_MODEL_ID?.trim();
  return configured && configured.length > 0
    ? configured
    : "gemini-3.5-flash-lite";
}

export const DEFAULT_SCHOLARSHIP_TASK_REQUEST = [
  "Find suitable scholarships for my current academic profile.",
  "Prioritize scholarships that are open for applications and that I am potentially eligible for.",
  "Verify application deadlines, eligibility requirements, scholarship benefits and official application links.",
  "Generate an Excel workbook comparing the results and explaining why each opportunity matches my profile.",
].join(" ");

export interface AgentTemplateDefinition {
  id: string;
  name: string;
  description: string;
  provider: "gemini";
  defaultModelId: string;
  outputFormat: { type: "spreadsheet" | "markdown" };
  enabledTools: readonly string[];
  enabledSkills: readonly string[];
  defaultInstructions: string;
  defaultSuccessCriteria: readonly string[];
  defaultBudgetLimits: BudgetLimits;
  allowDestructiveActions: false;
  buildCreateAgentInput: (options?: {
    studentProfile?: StudentProfileInput;
    modelId?: string;
    name?: string;
    budgetLimits?: Partial<BudgetLimits>;
  }) => CreateAgentInput;
}

export const SCHOLARSHIP_DISCOVERY_TEMPLATE: AgentTemplateDefinition = {
  id: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
  name: "Scholarship Discovery Agent",
  description:
    "Researches live scholarship portals, evaluates eligibility honestly against a student profile, verifies deadlines and primary sources, and produces a 3-sheet Excel comparison workbook.",
  provider: "gemini",
  defaultModelId: resolveConfiguredGeminiModelId(),
  outputFormat: { type: "spreadsheet" },
  enabledTools: [
    "read_knowledge",
    "web_search",
    "read_webpage",
    "generate_spreadsheet",
  ],
  enabledSkills: [
    "web_research",
    "eligibility_matching",
    "spreadsheet_generation",
  ],
  defaultInstructions: SCHOLARSHIP_DISCOVERY_INSTRUCTIONS,
  defaultSuccessCriteria: [...SCHOLARSHIP_DISCOVERY_SUCCESS_CRITERIA],
  defaultBudgetLimits: {
    ...HARD_BUDGET_LIMITS,
    maxSteps: 14,
    maxSearches: 5,
    maxWebpageReads: 6,
    maxToolExecutionMs: 120_000,
    maxModelCalls: 18,
  },
  allowDestructiveActions: false,
  buildCreateAgentInput(options) {
    const profile = options?.studentProfile
      ? studentProfileSchema.parse(options.studentProfile)
      : SAMPLE_DEMO_STUDENT_PROFILE;
    const modelId = options?.modelId ?? resolveConfiguredGeminiModelId();
    const resourceConfig: BudgetLimits = {
      ...this.defaultBudgetLimits,
      ...(options?.budgetLimits ?? {}),
    };

    return {
      name: options?.name?.trim() || this.name,
      description: this.description,
      instructions: this.defaultInstructions,
      knowledge_context: {
        studentProfile: formatStudentProfileKnowledge(profile),
        deliverableRequirements: {
          filename: "scholarship-discovery-results.xlsx",
          sheets: [
            "Scholarship Shortlist",
            "Eligibility Analysis",
            "Sources & Verification",
          ],
        },
      },
      model_config: {
        provider: "gemini",
        modelId,
        temperature: 0.1,
        maxOutputTokens: 2048,
      },
      enabled_tools: [...this.enabledTools],
      enabled_skills: [...this.enabledSkills],
      output_format: { ...this.outputFormat },
      success_criteria: [...this.defaultSuccessCriteria],
      permissions: { allowDestructiveActions: false },
      resource_config: { ...resourceConfig } as Record<string, unknown>,
      template_id: this.id,
      definition_version: 1,
    };
  },
};
