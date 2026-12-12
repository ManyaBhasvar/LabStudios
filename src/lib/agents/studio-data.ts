import "server-only";
import { cookies } from "next/headers";
import { HARD_BUDGET_LIMITS } from "@/core/harness/schemas";
import { DEFAULT_EXTENDED_RUN_LIMITS } from "@/core/resources/limits";
import { getTrustedSkillRegistry } from "@/core/skills/loader";
import {
  mapAgentRecordToStudioState,
  STUDIO_SKILL_IDS,
  STUDIO_TOOL_IDS,
  type StudioAgentInitialState,
  type StudioCatalog,
  type StudioSkillDescriptor,
  type StudioSkillId,
  type StudioToolDescriptor,
  type StudioToolId,
} from "@/lib/agents/configuration-schema";
import { getAgentForOwner } from "@/lib/database/agents";
import {
  DEMO_SESSION_COOKIE_NAME,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveConfiguredGeminiModelId } from "@/templates/scholarship-discovery/template";
import { createDefaultToolRegistry } from "@/tools/index";

const TOOL_PURPOSES: Record<StudioToolId, string> = {
  read_knowledge: "Loads your saved agent instructions and knowledge context.",
  web_search: "Finds public URLs and discovery snippets using live web search.",
  read_webpage: "Extracts primary text from discovered pages for verification.",
  generate_spreadsheet:
    "Builds downloadable multi-sheet Excel (.xlsx) deliverables.",
  generate_report:
    "Generates structured downloadable Markdown (.md) deliverables.",
  delete_artifact:
    "Protected destructive action gated by explicit human approval (Checkpoint 13).",
};

function formatModelDisplayLabel(modelId: string): string {
  if (modelId === "gemini-3.5-flash-lite") {
    return "Gemini 3.5 Flash Lite";
  }
  return modelId;
}

/**
 * Loads safe server-backed catalog metadata directly from existing registries
 * without exposing API credentials or triggering live model calls.
 */
export function loadStudioCatalog(): StudioCatalog {
  const toolRegistry = createDefaultToolRegistry();
  const skillRegistry = getTrustedSkillRegistry();
  const configuredModelId = resolveConfiguredGeminiModelId();

  const tools: StudioToolDescriptor[] = toolRegistry
    .listMetadata()
    .filter((t): t is typeof t & { id: StudioToolId } =>
      (STUDIO_TOOL_IDS as readonly string[]).includes(t.id)
    )
    .map((meta) => ({
      id: meta.id,
      name: meta.name,
      description: meta.description,
      purpose: TOOL_PURPOSES[meta.id] ?? meta.description,
      riskLevel: meta.riskLevel,
      requiresApproval: meta.requiresApproval,
    }));

  const skills: StudioSkillDescriptor[] = skillRegistry
    .listAll()
    .filter((s): s is typeof s & { id: StudioSkillId } =>
      (STUDIO_SKILL_IDS as readonly string[]).includes(s.id)
    )
    .map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      recommendedTools: [...s.recommendedTools],
      applicableTasks: [...s.applicableTasks],
    }));

  return {
    model: {
      provider: "gemini",
      modelId: configuredModelId,
      label: formatModelDisplayLabel(configuredModelId),
    },
    tools,
    skills,
    resourceLimits: {
      maxSteps: HARD_BUDGET_LIMITS.maxSteps,
      maxSearches: HARD_BUDGET_LIMITS.maxSearches,
      maxWebpageReads: HARD_BUDGET_LIMITS.maxWebpageReads,
      maxToolExecutionMs: HARD_BUDGET_LIMITS.maxToolExecutionMs,
      maxModelCalls: HARD_BUDGET_LIMITS.maxModelCalls,
      maxPhysicalModelAttempts: DEFAULT_EXTENDED_RUN_LIMITS.maxPhysicalModelAttempts,
      maxPhysicalToolAttempts: DEFAULT_EXTENDED_RUN_LIMITS.maxPhysicalToolAttempts,
      maxTotalTokens: DEFAULT_EXTENDED_RUN_LIMITS.maxTotalTokens,
    },
  };
}

export type EditableAgentLoadResult =
  | { status: "ready"; agent: StudioAgentInitialState }
  | { status: "uninitialized" | "not_found" | "error"; message: string };

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function loadEditableAgentForSession(
  agentId: string
): Promise<EditableAgentLoadResult> {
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
        message: "Initialize your demo workspace before loading agent settings.",
      };
    }

    const client = createServerSupabaseClient();
    const record = await getAgentForOwner(
      client,
      verification.session.ownerId,
      agentId
    );

    if (!record) {
      return {
        status: "not_found",
        message:
          "Agent was not found in your current demo workspace.",
      };
    }

    const configuredModelId = resolveConfiguredGeminiModelId();

    return {
      status: "ready",
      agent: mapAgentRecordToStudioState(record, configuredModelId),
    };
  } catch {
    return {
      status: "error",
      message: "Unable to load agent configuration from the database right now.",
    };
  }
}

