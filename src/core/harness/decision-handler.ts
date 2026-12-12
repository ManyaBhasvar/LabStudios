import "server-only";
import { checkBudgetForTool } from "@/core/resources/basic-budget";
import type {
  AgentDefinition,
  BoundedObservation,
  BudgetLimits,
  ExecutionStage,
  UsageCounters,
} from "@/core/harness/types";
import type { AgentDecision } from "@/providers/schemas";
import type { ToolGateway } from "@/tools/gateway";
import type { ToolEvidenceReference, ToolResult } from "@/tools/types";

export interface HandleCallToolParams {
  decision: Extract<AgentDecision, { type: "call_tool" }>;
  ownerId: string;
  runId: string;
  stepSequence: number;
  definition: AgentDefinition;
  activeTools?: readonly string[];
  currentStage: ExecutionStage;
  limits: BudgetLimits;
  usage: UsageCounters;
  toolGateway: ToolGateway;
  abortSignal?: AbortSignal;
}

export interface HandleCallToolOutcome {
  kind: "executed" | "approval_required" | "budget_exceeded";
  budgetReason?: string;
  toolResult?: ToolResult<unknown>;
  observation?: BoundedObservation;
  artifactId?: string;
  evidenceRows: Array<{
    source_url: string | null;
    excerpt: string;
    source_reference: Record<string, unknown>;
    verification_method: string;
    verification_status: string;
    retrieved_at: string;
    metadata: Record<string, unknown>;
  }>;
}

function summarizeToolData(
  toolName: string,
  result: ToolResult<unknown>
): { summary: string; excerpt?: string; artifactId?: string; truncated?: boolean } {
  if (result.status !== "success" || !result.data) {
    return {
      summary: result.error
        ? `${toolName} failed (${result.error.code}): ${result.error.message}`
        : `${toolName} did not succeed (${result.status}).`,
    };
  }

  const data = result.data as Record<string, unknown>;

  if (toolName === "web_search") {
    const items = Array.isArray(data.results)
      ? (data.results as Array<Record<string, unknown>>)
      : [];
    const lines = items.map(
      (item, idx) =>
        `${idx + 1}. ${String(item.title ?? "")} (${String(item.url ?? "")}): ${String(item.snippet ?? "").slice(0, 220)}`
    );
    return {
      summary: `web_search returned ${items.length} discovery results.`,
      excerpt: lines.join("\n"),
    };
  }

  if (toolName === "read_webpage") {
    const sourceUrl = String(data.sourceUrl ?? "");
    const content = String(data.content ?? "");
    const truncated = Boolean(data.truncated);
    return {
      summary: `read_webpage extracted ${content.length} chars from ${sourceUrl}${truncated ? " (truncated)" : ""}.`,
      excerpt: content.slice(0, 1800),
      truncated,
    };
  }

  if (toolName === "read_knowledge") {
    const hasKnowledge = Boolean(data.hasKnowledge);
    const instructions =
      typeof data.instructions === "string" ? data.instructions : "";
    const kc = data.knowledgeContext ? JSON.stringify(data.knowledgeContext) : "";
    return {
      summary: hasKnowledge
        ? `read_knowledge retrieved authorized context from ${String(data.source ?? "snapshot")}.`
        : "read_knowledge found no extra knowledge context.",
      excerpt: [instructions, kc].filter(Boolean).join("\n").slice(0, 1500),
      truncated: Boolean(data.truncated),
    };
  }

  if (toolName === "generate_spreadsheet" || toolName === "generate_report") {
    const artifactId =
      typeof data.artifactId === "string" ? data.artifactId : undefined;
    const filename = String(data.filename ?? "artifact");
    return {
      summary: `${toolName} created artifact "${filename}" (id=${artifactId ?? "unknown"}, size=${String(data.fileSize ?? 0)} bytes).`,
      artifactId,
    };
  }

  return {
    summary: `${toolName} succeeded.`,
  };
}

function mapEvidenceReferences(
  toolName: string,
  refs: ToolEvidenceReference[],
  truncatedFlag?: boolean,
  fullWebpageContent?: string
): HandleCallToolOutcome["evidenceRows"] {
  return refs.map((ref, idx) => ({
    source_url: ref.sourceUrl,
    excerpt: (ref.excerpt ?? "").slice(0, 2000),
    source_reference: {
      tool: toolName,
      isDiscoveryOnly: Boolean(ref.isDiscoveryOnly),
    },
    verification_method: ref.verificationMethod,
    verification_status: ref.verificationStatus,
    retrieved_at: ref.retrievedAt,
    metadata: {
      isDiscoveryOnly: Boolean(ref.isDiscoveryOnly),
      truncated: Boolean(truncatedFlag),
      ...(idx === 0 && typeof fullWebpageContent === "string" && fullWebpageContent.length > 0
        ? { fullContent: fullWebpageContent.slice(0, 8000) }
        : {}),
    },
  }));
}

export async function handleCallToolDecision(
  params: HandleCallToolParams
): Promise<HandleCallToolOutcome> {
  const {
    decision,
    ownerId,
    runId,
    stepSequence,
    definition,
    activeTools,
    currentStage,
    limits,
    usage,
    toolGateway,
    abortSignal,
  } = params;

  // Check if tool is registered & whether it requires approval (destructive gate)
  const registry = toolGateway.getRegistry();
  if (registry.has(decision.toolName)) {
    const registeredTool = registry.get(decision.toolName);
    if (
      registeredTool.riskLevel === "destructive" ||
      registeredTool.requiresApproval
    ) {
      return {
        kind: "approval_required",
        observation: {
          stepSequence,
          actionName: decision.toolName,
          status: "approval_required",
          summary: `Protected destructive action "${decision.toolName}" requires explicit human approval and was blocked.`,
        },
        evidenceRows: [],
      };
    }
  }

  // Enforce deterministic budget guard before tool dispatch
  const budgetCheck = checkBudgetForTool(limits, usage, decision.toolName);
  if (!budgetCheck.allowed) {
    return {
      kind: "budget_exceeded",
      budgetReason: budgetCheck.reason,
      evidenceRows: [],
    };
  }

  // Intersect immutable enabledTools with active harness tools so ToolGateway enforces capability boundaries.
  const effectiveEnabledTools = activeTools
    ? definition.enabledTools.filter((toolId) => activeTools.includes(toolId))
    : definition.enabledTools;

  const invocationId = `${runId}-step-${stepSequence}`;
  const result = await toolGateway.execute(decision.toolName, decision.arguments, {
    ownerId,
    runId,
    agentConfig: {
      agentId: definition.id,
      enabledTools: effectiveEnabledTools,
      permissions: definition.permissions as unknown as Record<string, unknown>,
      instructions: definition.instructions,
      knowledgeContext: definition.knowledgeContext,
      runSnapshot: {
        id: definition.id,
        instructions: definition.instructions,
        knowledge_context: definition.knowledgeContext,
      },
    },
    currentStage,
    invocationId,
    idempotencyKey: invocationId,
    abortSignal,
  });

  if (result.status === "approval_required") {
    return {
      kind: "approval_required",
      toolResult: result,
      observation: {
        stepSequence,
        actionName: decision.toolName,
        status: "approval_required",
        summary:
          result.error?.message ??
          `Tool "${decision.toolName}" requires approval.`,
      },
      evidenceRows: [],
    };
  }

  const summarized = summarizeToolData(decision.toolName, result);
  const rawWebContent =
    result.status === "success" &&
    decision.toolName === "read_webpage" &&
    typeof result.data === "object" &&
    result.data !== null &&
    typeof (result.data as Record<string, unknown>).content === "string"
      ? ((result.data as Record<string, unknown>).content as string)
      : undefined;

  const evidenceRows = mapEvidenceReferences(
    decision.toolName,
    result.evidenceReferences,
    summarized.truncated,
    rawWebContent
  );

  return {
    kind: "executed",
    toolResult: result,
    artifactId: summarized.artifactId,
    observation: {
      stepSequence,
      actionName: decision.toolName,
      status: result.status === "success" ? "completed" : "failed",
      summary: summarized.summary,
      untrustedDataExcerpt: summarized.excerpt,
      artifactId: summarized.artifactId,
      truncated: summarized.truncated,
    },
    evidenceRows,
  };
}
