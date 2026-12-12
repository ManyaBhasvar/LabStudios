import { z } from "zod";
import {
  SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
} from "@/templates/scholarship-discovery/template";
import { studentProfileSchema } from "@/templates/scholarship-discovery/profile-schema";
import type { AgentRecord } from "@/types/agent";

export const STUDIO_TOOL_IDS = [
  "read_knowledge",
  "web_search",
  "read_webpage",
  "generate_spreadsheet",
  "generate_report",
  "delete_artifact",
] as const;

export type StudioToolId = (typeof STUDIO_TOOL_IDS)[number];

export const STUDIO_SKILL_IDS = [
  "web_research",
  "eligibility_matching",
  "spreadsheet_generation",
] as const;

export type StudioSkillId = (typeof STUDIO_SKILL_IDS)[number];

export const STUDIO_OUTPUT_FORMATS = ["spreadsheet", "markdown"] as const;
export type StudioOutputFormat = (typeof STUDIO_OUTPUT_FORMATS)[number];

export const PRIVILEGED_SUBMISSION_KEYS = [
  "ownerId",
  "owner_id",
  "allowDestructiveActions",
  "verificationBypass",
  "unrestrictedResources",
  "permissions",
  "resourceConfig",
  "resource_config",
  "templateId",
  "template_id",
  "definitionVersion",
  "definition_version",
] as const;

export const MAX_AGENT_NAME_CHARS = 200;
export const MAX_AGENT_DESCRIPTION_CHARS = 2000;
export const MAX_AGENT_INSTRUCTIONS_CHARS = 12_000;
export const MAX_AGENT_KNOWLEDGE_CHARS = 10_000;
export const MAX_SUCCESS_CRITERIA_ITEMS = 20;
export const MAX_SUCCESS_CRITERION_CHARS = 400;

export const SCHOLARSHIP_MANDATORY_TOOLS: readonly StudioToolId[] = [
  "read_knowledge",
  "web_search",
  "read_webpage",
  "generate_spreadsheet",
];

export interface StudioToolDescriptor {
  id: StudioToolId;
  name: string;
  description: string;
  purpose: string;
  riskLevel: "read" | "write" | "destructive";
  requiresApproval: boolean;
}

export interface StudioSkillDescriptor {
  id: StudioSkillId;
  name: string;
  description: string;
  recommendedTools: readonly string[];
  applicableTasks: readonly string[];
}

export interface StudioModelDescriptor {
  provider: "gemini";
  modelId: string;
  label: string;
}

export interface StudioResourceLimitsSummary {
  maxSteps: number;
  maxSearches: number;
  maxWebpageReads: number;
  maxToolExecutionMs: number;
  maxModelCalls: number;
  maxPhysicalModelAttempts: number;
  maxPhysicalToolAttempts: number;
  maxTotalTokens: number;
}

export interface StudioCatalog {
  model: StudioModelDescriptor;
  tools: StudioToolDescriptor[];
  skills: StudioSkillDescriptor[];
  resourceLimits: StudioResourceLimitsSummary;
}

export interface StudioAgentInitialState {
  id: string;
  name: string;
  description: string;
  instructions: string;
  knowledgeNotes: string;
  hasStructuredStudentProfile: boolean;
  studentProfileSummary: Record<string, unknown> | null;
  modelProvider: "gemini";
  modelId: string;
  enabledTools: StudioToolId[];
  enabledSkills: StudioSkillId[];
  outputFormat: StudioOutputFormat;
  successCriteria: string[];
  templateId: string | null;
  definitionVersion: number;
  updatedAt: string;
}

export const agentStudioSubmissionSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Agent name is required.")
      .max(
        MAX_AGENT_NAME_CHARS,
        `Agent name must be at most ${MAX_AGENT_NAME_CHARS} characters.`
      ),
    description: z
      .string()
      .trim()
      .max(
        MAX_AGENT_DESCRIPTION_CHARS,
        `Description must be at most ${MAX_AGENT_DESCRIPTION_CHARS} characters.`
      )
      .default(""),
    instructions: z
      .string()
      .max(
        MAX_AGENT_INSTRUCTIONS_CHARS,
        `Instructions must be at most ${MAX_AGENT_INSTRUCTIONS_CHARS} characters.`
      )
      .default(""),
    knowledgeNotes: z
      .string()
      .max(
        MAX_AGENT_KNOWLEDGE_CHARS,
        `Knowledge context must be at most ${MAX_AGENT_KNOWLEDGE_CHARS} characters.`
      )
      .default(""),
    modelProvider: z.literal("gemini").default("gemini"),
    modelId: z.string().trim().min(1, "A supported model ID is required."),
    enabledTools: z
      .array(z.enum(STUDIO_TOOL_IDS))
      .max(STUDIO_TOOL_IDS.length)
      .refine(
        (items) => new Set(items).size === items.length,
        "Duplicate tool identifiers are not allowed."
      ),
    enabledSkills: z
      .array(z.enum(STUDIO_SKILL_IDS))
      .max(STUDIO_SKILL_IDS.length)
      .refine(
        (items) => new Set(items).size === items.length,
        "Duplicate skill identifiers are not allowed."
      ),
    outputFormat: z.enum(STUDIO_OUTPUT_FORMATS),
    successCriteria: z
      .array(
        z
          .string()
          .trim()
          .min(1, "Success criterion cannot be blank.")
          .max(
            MAX_SUCCESS_CRITERION_CHARS,
            `Each criterion must be at most ${MAX_SUCCESS_CRITERION_CHARS} characters.`
          )
      )
      .max(
        MAX_SUCCESS_CRITERIA_ITEMS,
        `At most ${MAX_SUCCESS_CRITERIA_ITEMS} criteria are supported.`
      )
      .default([]),
    expectedUpdatedAt: z.string().optional(),
    clientSubmissionId: z.string().uuid().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const requiredOutputTool =
      data.outputFormat === "spreadsheet"
        ? "generate_spreadsheet"
        : "generate_report";

    if (!data.enabledTools.includes(requiredOutputTool)) {
      ctx.addIssue({
        code: "custom",
        path: ["outputFormat"],
        message:
          data.outputFormat === "spreadsheet"
            ? 'Spreadsheet output requires enabling the "generate_spreadsheet" tool.'
            : 'Markdown report output requires enabling the "generate_report" tool.',
      });
    }
  });

export type AgentStudioSubmission = z.infer<typeof agentStudioSubmissionSchema>;

export const scholarshipTemplateSubmissionSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Agent name is required.")
      .max(MAX_AGENT_NAME_CHARS)
      .optional(),
    studentProfile: studentProfileSchema,
    clientSubmissionId: z.string().uuid().optional(),
  })
  .strict();

export type ScholarshipTemplateSubmission = z.infer<
  typeof scholarshipTemplateSubmissionSchema
>;

export function findUnexpectedPrivilegedFields(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return [];
  }
  const obj = raw as Record<string, unknown>;
  return PRIVILEGED_SUBMISSION_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(obj, key)
  );
}

export function validateTemplateEditCompatibility(params: {
  templateId: string | null;
  submission: AgentStudioSubmission;
}): string[] {
  const { templateId, submission } = params;
  if (templateId !== SCHOLARSHIP_DISCOVERY_TEMPLATE_ID) {
    return [];
  }

  const errors: string[] = [];
  if (submission.outputFormat !== "spreadsheet") {
    errors.push(
      "Scholarship Discovery agents require spreadsheet output to preserve verified workbook generation."
    );
  }
  for (const requiredTool of SCHOLARSHIP_MANDATORY_TOOLS) {
    if (!submission.enabledTools.includes(requiredTool)) {
      errors.push(
        `Scholarship Discovery agents must keep the "${requiredTool}" tool enabled.`
      );
    }
  }
  if (submission.enabledTools.includes("delete_artifact")) {
    errors.push(
      "Scholarship Discovery templates enforce non-destructive tools and do not permit enabling delete_artifact."
    );
  }
  return errors;
}

export function getOutputCompatibilityError(
  outputFormat: StudioOutputFormat,
  enabledTools: readonly StudioToolId[]
): { requiredTool: StudioToolId; message: string } | null {
  const requiredTool: StudioToolId =
    outputFormat === "spreadsheet" ? "generate_spreadsheet" : "generate_report";
  if (enabledTools.includes(requiredTool)) {
    return null;
  }
  return {
    requiredTool,
    message:
      outputFormat === "spreadsheet"
        ? 'Spreadsheet output requires the "generate_spreadsheet" tool to produce downloadable workbooks.'
        : 'Markdown output requires the "generate_report" tool to produce downloadable reports.',
  };
}

export function buildDefaultNewAgentState(
  catalog: StudioCatalog
): Omit<StudioAgentInitialState, "id" | "definitionVersion" | "updatedAt"> {
  return {
    name: "",
    description: "",
    instructions: "",
    knowledgeNotes: "",
    hasStructuredStudentProfile: false,
    studentProfileSummary: null,
    modelProvider: catalog.model.provider,
    modelId: catalog.model.modelId,
    enabledTools: [
      "read_knowledge",
      "web_search",
      "read_webpage",
      "generate_spreadsheet",
    ],
    enabledSkills: ["web_research", "spreadsheet_generation"],
    outputFormat: "spreadsheet",
    successCriteria: [],
    templateId: null,
  };
}

export function extractKnowledgeNotesFromRecord(
  knowledgeContext: Record<string, unknown> | null | undefined
): {
  knowledgeNotes: string;
  hasStructuredStudentProfile: boolean;
  studentProfileSummary: Record<string, unknown> | null;
} {
  if (!knowledgeContext || typeof knowledgeContext !== "object") {
    return {
      knowledgeNotes: "",
      hasStructuredStudentProfile: false,
      studentProfileSummary: null,
    };
  }

  const rawNotes =
    typeof knowledgeContext.notes === "string"
      ? knowledgeContext.notes
      : typeof knowledgeContext.text === "string"
        ? knowledgeContext.text
        : "";

  const sp =
    knowledgeContext.studentProfile &&
    typeof knowledgeContext.studentProfile === "object" &&
    !Array.isArray(knowledgeContext.studentProfile)
      ? (knowledgeContext.studentProfile as Record<string, unknown>)
      : null;

  return {
    knowledgeNotes: rawNotes,
    hasStructuredStudentProfile: sp !== null,
    studentProfileSummary: sp,
  };
}

export function mapAgentRecordToStudioState(
  record: AgentRecord,
  fallbackModelId: string
): StudioAgentInitialState {
  const rawModelId =
    typeof record.model_config?.modelId === "string" &&
    record.model_config.modelId.trim().length > 0
      ? record.model_config.modelId.trim()
      : fallbackModelId;

  const rawFormat = record.output_format?.type;
  const outputFormat: StudioOutputFormat = (
    STUDIO_OUTPUT_FORMATS as readonly string[]
  ).includes(String(rawFormat))
    ? (rawFormat as StudioOutputFormat)
    : "spreadsheet";

  const enabledTools = (
    Array.isArray(record.enabled_tools) ? record.enabled_tools : []
  ).filter(
    (t): t is StudioToolId =>
      typeof t === "string" &&
      (STUDIO_TOOL_IDS as readonly string[]).includes(t)
  );

  const enabledSkills = (
    Array.isArray(record.enabled_skills) ? record.enabled_skills : []
  ).filter(
    (s): s is StudioSkillId =>
      typeof s === "string" &&
      (STUDIO_SKILL_IDS as readonly string[]).includes(s)
  );

  const successCriteria = (
    Array.isArray(record.success_criteria) ? record.success_criteria : []
  ).filter((c): c is string => typeof c === "string" && c.trim().length > 0);

  const extractedKnowledge = extractKnowledgeNotesFromRecord(
    record.knowledge_context
  );

  return {
    id: record.id,
    name: record.name,
    description: record.description,
    instructions: record.instructions,
    knowledgeNotes: extractedKnowledge.knowledgeNotes,
    hasStructuredStudentProfile: extractedKnowledge.hasStructuredStudentProfile,
    studentProfileSummary: extractedKnowledge.studentProfileSummary,
    modelProvider: "gemini",
    modelId: rawModelId,
    enabledTools,
    enabledSkills,
    outputFormat,
    successCriteria,
    templateId: record.template_id,
    definitionVersion: record.definition_version,
    updatedAt: record.updated_at,
  };
}

