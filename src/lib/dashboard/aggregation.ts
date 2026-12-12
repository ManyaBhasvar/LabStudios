import {
  computeActualDurationMs,
  truncateSummaryText,
  type AgentOutputType,
  type DashboardActivitySummary,
  type DashboardAgentSummary,
  type DashboardStats,
  type WorkspaceDashboardData,
} from "@/lib/dashboard/formatters";
import type { AgentRecord } from "@/types/agent";
import type { ArtifactRecord } from "@/types/artifact";
import type { RunRecord } from "@/types/run";

export type RawDashboardAgentRow = Pick<
  AgentRecord,
  | "id"
  | "owner_id"
  | "name"
  | "description"
  | "output_format"
  | "enabled_tools"
  | "template_id"
  | "definition_version"
  | "created_at"
  | "updated_at"
>;

export type RawDashboardRunRow = Pick<
  RunRecord,
  | "id"
  | "owner_id"
  | "agent_id"
  | "user_request"
  | "status"
  | "current_stage"
  | "started_at"
  | "completed_at"
  | "created_at"
>;

export type RawDashboardArtifactRow = Pick<
  ArtifactRecord,
  "id" | "owner_id" | "run_id" | "status"
>;

function extractOutputType(outputFormat: Record<string, unknown> | null): AgentOutputType {
  const raw = outputFormat?.type;
  if (raw === "spreadsheet") return "spreadsheet";
  if (raw === "markdown") return "markdown";
  return "unknown";
}

function normalizeToolsList(tools: unknown[]): string[] {
  return tools.filter((t): t is string => typeof t === "string" && t.trim().length > 0);
}

export function buildWorkspaceDashboardDataFromRecords(params: {
  ownerId: string;
  sessionExpiresAt: string | null;
  agents: readonly RawDashboardAgentRow[];
  runs: readonly RawDashboardRunRow[];
  artifacts: readonly RawDashboardArtifactRow[];
  recentAgentLimit?: number;
  recentActivityLimit?: number;
}): WorkspaceDashboardData {
  const {
    ownerId,
    sessionExpiresAt,
    agents,
    runs,
    artifacts,
    recentAgentLimit = 5,
    recentActivityLimit = 6,
  } = params;

  const ownerAgents = agents.filter((a) => a.owner_id === ownerId);
  const ownerRuns = runs.filter((r) => r.owner_id === ownerId);
  const readyOwnerArtifacts = artifacts.filter(
    (art) => art.owner_id === ownerId && art.status === "ready"
  );

  const readyArtifactCountByRun = new Map<string, number>();
  for (const art of readyOwnerArtifacts) {
    readyArtifactCountByRun.set(
      art.run_id,
      (readyArtifactCountByRun.get(art.run_id) ?? 0) + 1
    );
  }

  const agentNameById = new Map<string, string>();
  const mappedAgents: DashboardAgentSummary[] = [...ownerAgents]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((agent) => {
      agentNameById.set(agent.id, agent.name);
      const tools = normalizeToolsList(
        Array.isArray(agent.enabled_tools) ? agent.enabled_tools : []
      );
      return {
        id: agent.id,
        name: agent.name,
        description: agent.description,
        outputFormat: extractOutputType(agent.output_format),
        enabledToolsCount: tools.length,
        enabledToolsPreview: tools.slice(0, 4),
        templateId: agent.template_id ?? null,
        definitionVersion: agent.definition_version,
        createdAt: agent.created_at,
        updatedAt: agent.updated_at,
      };
    });

  const sortedRuns = [...ownerRuns].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );

  const mappedRuns: DashboardActivitySummary[] = sortedRuns
    .slice(0, recentActivityLimit)
    .map((run) => ({
      id: run.id,
      agentId: run.agent_id,
      agentName: agentNameById.get(run.agent_id) ?? "Agent Run",
      status: run.status,
      currentStage: run.current_stage,
      requestSummary: truncateSummaryText(run.user_request, 120),
      createdAt: run.created_at,
      startedAt: run.started_at,
      completedAt: run.completed_at,
      durationMs: computeActualDurationMs(run.started_at, run.completed_at),
      availableArtifactCount: readyArtifactCountByRun.get(run.id) ?? 0,
    }));

  const stats: DashboardStats = {
    totalAgents: mappedAgents.length,
    totalRuns: sortedRuns.length,
    completedRuns: sortedRuns.filter((r) => r.status === "completed").length,
    availableArtifacts: readyOwnerArtifacts.length,
  };

  return {
    status: "ready",
    workspaceId: ownerId,
    sessionExpiresAt,
    stats,
    recentAgents: mappedAgents.slice(0, recentAgentLimit),
    allAgents: mappedAgents,
    recentActivity: mappedRuns,
    errorMessage: null,
  };
}
