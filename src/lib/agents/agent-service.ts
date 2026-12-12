import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HARD_BUDGET_LIMITS, KNOWN_TOOL_IDS } from "@/core/harness/schemas";
import {
  agentStudioSubmissionSchema,
  findUnexpectedPrivilegedFields,
  scholarshipTemplateSubmissionSchema,
  validateTemplateEditCompatibility,
  type AgentStudioSubmission,
} from "@/lib/agents/configuration-schema";
import { loadStudioCatalog } from "@/lib/agents/studio-data";
import {
  createAgentForOwner,
  getAgentForOwner,
  updateAgentForOwner,
} from "@/lib/database/agents";
import { DatabaseError } from "@/lib/database/errors";
import { instantiateTemplateForOwner } from "@/templates/registry";
import {
  SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
} from "@/templates/scholarship-discovery/template";
import { SCHOLARSHIP_DISCOVERY_SUCCESS_CRITERIA } from "@/templates/scholarship-discovery/success-criteria";
import type { AgentRecord } from "@/types/agent";

export class AgentStudioValidationError extends Error {
  readonly statusCode: number;
  readonly fieldErrors: Record<string, string[]>;

  constructor(
    message: string,
    fieldErrors: Record<string, string[]> = {},
    statusCode = 400
  ) {
    super(message);
    this.name = "AgentStudioValidationError";
    this.fieldErrors = fieldErrors;
    this.statusCode = statusCode;
  }
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertSafeSubmissionObject(rawPayload: unknown): Record<string, unknown> {
  if (
    typeof rawPayload !== "object" ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    throw new AgentStudioValidationError(
      "Request payload must be a JSON object."
    );
  }

  const privileged = findUnexpectedPrivilegedFields(rawPayload);
  if (privileged.length > 0) {
    throw new AgentStudioValidationError(
      `Protected or privileged field(s) cannot be modified by clients: ${privileged.join(", ")}.`,
      { _form: [`Rejected restricted field(s): ${privileged.join(", ")}.`] }
    );
  }

  return rawPayload as Record<string, unknown>;
}

function parseValidatedSubmission(rawPayload: unknown): AgentStudioSubmission {
  assertSafeSubmissionObject(rawPayload);

  const parsed = agentStudioSubmissionSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key =
        issue.path.length > 0 ? String(issue.path[0]) : "_form";
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    throw new AgentStudioValidationError(
      parsed.error.issues[0]?.message ?? "Agent configuration is invalid.",
      fieldErrors
    );
  }

  const catalog = loadStudioCatalog();
  if (parsed.data.modelId !== catalog.model.modelId) {
    throw new AgentStudioValidationError(
      `Unsupported model "${parsed.data.modelId}". Only "${catalog.model.modelId}" is currently configured.`,
      {
        modelId: [
          `Select the verified configured model (${catalog.model.modelId}).`,
        ],
      }
    );
  }

  for (const toolId of parsed.data.enabledTools) {
    if (!(KNOWN_TOOL_IDS as readonly string[]).includes(toolId)) {
      throw new AgentStudioValidationError(`Unknown tool "${toolId}".`, {
        enabledTools: [`Tool "${toolId}" is not registered.`],
      });
    }
  }

  return parsed.data;
}

export async function createCustomAgentForSession(
  client: SupabaseClient,
  ownerId: string,
  rawPayload: unknown
): Promise<AgentRecord> {
  const submission = parseValidatedSubmission(rawPayload);

  // Check optional client submission idempotency marker against owner's agents cleanly
  if (submission.clientSubmissionId) {
    const { data: dupRow } = await client
      .from("agents")
      .select("*")
      .eq("owner_id", ownerId)
      .contains("knowledge_context", {
        _clientSubmissionId: submission.clientSubmissionId,
      })
      .maybeSingle();

    if (dupRow) {
      return dupRow as AgentRecord;
    }
  }

  const knowledgeContext: Record<string, unknown> = {
    notes: submission.knowledgeNotes,
  };
  if (submission.clientSubmissionId) {
    knowledgeContext._clientSubmissionId = submission.clientSubmissionId;
  }

  return createAgentForOwner(client, ownerId, {
    name: submission.name,
    description: submission.description,
    instructions: submission.instructions,
    knowledge_context: knowledgeContext,
    model_config: {
      provider: "gemini",
      modelId: submission.modelId,
    },
    enabled_tools: [...submission.enabledTools],
    enabled_skills: [...submission.enabledSkills],
    output_format: { type: submission.outputFormat },
    success_criteria: [...submission.successCriteria],
    permissions: { allowDestructiveActions: false },
    resource_config: { ...HARD_BUDGET_LIMITS } as Record<string, unknown>,
    template_id: null,
    definition_version: 1,
  });
}

export async function updateCustomAgentForSession(
  client: SupabaseClient,
  ownerId: string,
  agentId: string,
  rawPayload: unknown
): Promise<AgentRecord> {
  if (!UUID_REGEX.test(agentId)) {
    throw new AgentStudioValidationError("Invalid agent identifier.", {}, 400);
  }

  const existing = await getAgentForOwner(client, ownerId, agentId);
  if (!existing) {
    throw new DatabaseError(
      "NOT_FOUND",
      "Agent was not found in your workspace.",
      404
    );
  }

  const submission = parseValidatedSubmission(rawPayload);

  const templateIssues = validateTemplateEditCompatibility({
    templateId: existing.template_id,
    submission,
  });
  if (templateIssues.length > 0) {
    throw new AgentStudioValidationError(templateIssues[0], {
      enabledTools: templateIssues,
    });
  }

  const existingKnowledge =
    existing.knowledge_context && typeof existing.knowledge_context === "object"
      ? { ...existing.knowledge_context }
      : {};

  // Preserve protected structured student profile / deliverable requirements on template agents
  const mergedKnowledge: Record<string, unknown> = {
    ...existingKnowledge,
    notes: submission.knowledgeNotes,
  };

  let nextCriteria = [...submission.successCriteria];
  if (existing.template_id === SCHOLARSHIP_DISCOVERY_TEMPLATE_ID) {
    for (const mandatory of SCHOLARSHIP_DISCOVERY_SUCCESS_CRITERIA) {
      if (!nextCriteria.includes(mandatory)) {
        nextCriteria = [...nextCriteria, mandatory];
      }
    }
    if (nextCriteria.length > 20) {
      nextCriteria = nextCriteria.slice(0, 20);
    }
  }

  return updateAgentForOwner(
    client,
    ownerId,
    agentId,
    {
      name: submission.name,
      description: submission.description,
      instructions: submission.instructions,
      knowledge_context: mergedKnowledge,
      model_config: {
        provider: "gemini",
        modelId: submission.modelId,
      },
      enabled_tools: [...submission.enabledTools],
      enabled_skills: [...submission.enabledSkills],
      output_format: { type: submission.outputFormat },
      success_criteria: nextCriteria,
      permissions: { allowDestructiveActions: false },
      resource_config: { ...existing.resource_config },
      definition_version: existing.definition_version + 1,
    },
    { expectedUpdatedAt: submission.expectedUpdatedAt }
  );
}

export async function instantiateScholarshipAgentForSession(
  client: SupabaseClient,
  ownerId: string,
  rawPayload: unknown
): Promise<AgentRecord> {
  assertSafeSubmissionObject(rawPayload);

  const parsed = scholarshipTemplateSubmissionSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const pathStr = issue.path.join(".") || "studentProfile";
      fieldErrors[pathStr] = [...(fieldErrors[pathStr] ?? []), issue.message];
    }
    throw new AgentStudioValidationError(
      parsed.error.issues[0]?.message ?? "Student profile configuration is invalid.",
      fieldErrors
    );
  }

  return instantiateTemplateForOwner(client, ownerId, {
    templateId: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
    studentProfile: parsed.data.studentProfile,
    name: parsed.data.name,
  });
}
