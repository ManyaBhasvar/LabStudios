import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAgentForOwner } from "@/lib/database/agents";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ToolError } from "@/tools/errors";
import {
  type ReadKnowledgeInput,
  type ReadKnowledgeOutput,
  readKnowledgeInputSchema,
  readKnowledgeOutputSchema,
} from "@/tools/schemas";
import type { AgentTool } from "@/tools/types";

const MAX_INSTRUCTIONS_CHARS = 12_000;
const MAX_KNOWLEDGE_JSON_CHARS = 24_000;

export interface KnowledgeReaderToolOptions {
  supabaseClientFactory?: () => SupabaseClient;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function boundKnowledgeContext(raw: Record<string, unknown>): {
  bounded: Record<string, unknown>;
  truncated: boolean;
} {
  const serialized = JSON.stringify(raw);
  if (serialized.length <= MAX_KNOWLEDGE_JSON_CHARS) {
    return { bounded: raw, truncated: false };
  }

  const bounded: Record<string, unknown> = {};
  let runningLen = 2;
  let truncated = false;

  for (const [key, value] of Object.entries(raw)) {
    const entrySize = JSON.stringify({ [key]: value }).length;
    if (runningLen + entrySize > MAX_KNOWLEDGE_JSON_CHARS) {
      truncated = true;
      break;
    }
    bounded[key] = value;
    runningLen += entrySize;
  }

  return { bounded, truncated: true || truncated };
}

export function createKnowledgeReaderTool(
  options: KnowledgeReaderToolOptions = {}
): AgentTool<ReadKnowledgeInput, ReadKnowledgeOutput> {
  return {
    id: "read_knowledge",
    name: "Agent Knowledge Reader",
    description:
      "Read authorized user-provided instructions and knowledge context associated with the current agent or run snapshot.",
    inputSchema: readKnowledgeInputSchema,
    outputSchema: readKnowledgeOutputSchema,
    riskLevel: "read",
    requiresApproval: false,
    async execute(input, context) {
      const parsedInput = readKnowledgeInputSchema.parse(input);
      const targetAgentId = parsedInput.agentId ?? context.agentConfig.agentId;

      if (targetAgentId !== context.agentConfig.agentId) {
        throw new ToolError({
          code: "PERMISSION_DENIED",
          message: "Cannot read knowledge from an unrelated agent.",
          retryable: false,
          toolId: "read_knowledge",
          invocationId: context.invocationId,
          httpStatus: 403,
        });
      }

      const snapshot = asRecord(context.agentConfig.runSnapshot);
      let source: "run_snapshot" | "agent_record" = "run_snapshot";
      let rawInstructions: string | null = null;
      let rawKnowledge: Record<string, unknown> | null = null;

      if (snapshot) {
        const snapshotId = typeof snapshot.id === "string" ? snapshot.id : null;
        if (snapshotId && snapshotId !== targetAgentId) {
          throw new ToolError({
            code: "PERMISSION_DENIED",
            message: "Run snapshot agent identity mismatch.",
            retryable: false,
            toolId: "read_knowledge",
            invocationId: context.invocationId,
            httpStatus: 403,
          });
        }
        rawInstructions =
          typeof snapshot.instructions === "string"
            ? snapshot.instructions
            : null;
        rawKnowledge = asRecord(snapshot.knowledge_context);
      } else if (
        context.agentConfig.instructions !== undefined ||
        context.agentConfig.knowledgeContext !== undefined
      ) {
        source = "agent_record";
        rawInstructions = context.agentConfig.instructions ?? null;
        rawKnowledge = asRecord(context.agentConfig.knowledgeContext);
      } else {
        source = "agent_record";
        const client =
          options.supabaseClientFactory?.() ?? createServerSupabaseClient();
        const agent = await getAgentForOwner(
          client,
          context.ownerId,
          targetAgentId
        );
        if (!agent) {
          throw new ToolError({
            code: "PERMISSION_DENIED",
            message: "Authorized agent record was not found for this workspace.",
            retryable: false,
            toolId: "read_knowledge",
            invocationId: context.invocationId,
            httpStatus: 403,
          });
        }
        rawInstructions = agent.instructions;
        rawKnowledge = agent.knowledge_context;
      }

      let instructions: string | null = null;
      let knowledgeContext: Record<string, unknown> | null = null;
      let truncated = false;

      if (
        parsedInput.section === "all" ||
        parsedInput.section === "instructions"
      ) {
        const trimmed = rawInstructions?.trim() ?? "";
        if (trimmed.length > MAX_INSTRUCTIONS_CHARS) {
          instructions = trimmed.slice(0, MAX_INSTRUCTIONS_CHARS);
          truncated = true;
        } else {
          instructions = trimmed.length > 0 ? trimmed : null;
        }
      }

      if (
        parsedInput.section === "all" ||
        parsedInput.section === "knowledge_context"
      ) {
        if (rawKnowledge && Object.keys(rawKnowledge).length > 0) {
          const bounded = boundKnowledgeContext(rawKnowledge);
          knowledgeContext = bounded.bounded;
          if (bounded.truncated) {
            truncated = true;
          }
        }
      }

      const hasKnowledge =
        (instructions !== null && instructions.length > 0) ||
        (knowledgeContext !== null && Object.keys(knowledgeContext).length > 0);

      return {
        data: {
          agentId: targetAgentId,
          source,
          hasKnowledge,
          instructions,
          knowledgeContext,
          truncated,
        },
        metadata: {
          source,
          hasKnowledge,
        },
      };
    },
  };
}
