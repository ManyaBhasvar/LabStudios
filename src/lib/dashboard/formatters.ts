import type { RunStatus } from "@/types/run";

export type AgentOutputType = "spreadsheet" | "markdown" | "unknown";

export interface DashboardAgentSummary {
  id: string;
  name: string;
  description: string;
  outputFormat: AgentOutputType;
  enabledToolsCount: number;
  enabledToolsPreview: string[];
  templateId: string | null;
  definitionVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardActivitySummary {
  id: string;
  agentId: string;
  agentName: string;
  status: RunStatus;
  currentStage: string;
  requestSummary: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  availableArtifactCount: number;
}

export interface DashboardStats {
  totalAgents: number;
  totalRuns: number;
  completedRuns: number;
  availableArtifacts: number;
}

export type WorkspaceLoadStatus = "ready" | "uninitialized" | "error";

export interface WorkspaceDashboardData {
  status: WorkspaceLoadStatus;
  workspaceId: string | null;
  sessionExpiresAt: string | null;
  stats: DashboardStats;
  recentAgents: DashboardAgentSummary[];
  allAgents: DashboardAgentSummary[];
  recentActivity: DashboardActivitySummary[];
  errorMessage: string | null;
}

export const ZERO_DASHBOARD_STATS: DashboardStats = {
  totalAgents: 0,
  totalRuns: 0,
  completedRuns: 0,
  availableArtifacts: 0,
};

export interface StatusDisplayMeta {
  label: string;
  tone: "neutral" | "info" | "warning" | "success" | "destructive";
  description: string;
}

export const RUN_STATUS_META: Record<RunStatus, StatusDisplayMeta> = {
  pending: {
    label: "Pending",
    tone: "neutral",
    description: "Queued and waiting to start execution.",
  },
  running: {
    label: "Running",
    tone: "info",
    description: "Actively executing through the shared harness.",
  },
  paused: {
    label: "Paused",
    tone: "warning",
    description: "Paused with persistent checkpoint saved.",
  },
  awaiting_input: {
    label: "Awaiting Input",
    tone: "warning",
    description: "Waiting for user clarification before continuing.",
  },
  awaiting_approval: {
    label: "Awaiting Approval",
    tone: "warning",
    description: "Blocked until a protected action is approved or rejected.",
  },
  completed: {
    label: "Completed",
    tone: "success",
    description: "Finished and passed verification requirements.",
  },
  partially_completed: {
    label: "Partially Completed",
    tone: "warning",
    description: "Finished with partial deliverables within budget bounds.",
  },
  stopped: {
    label: "Stopped",
    tone: "neutral",
    description: "Stopped explicitly before completion.",
  },
  failed: {
    label: "Failed",
    tone: "destructive",
    description: "Terminated due to an unrecoverable error.",
  },
};

export function getRunStatusMeta(status: RunStatus): StatusDisplayMeta {
  return RUN_STATUS_META[status] ?? RUN_STATUS_META.pending;
}

export function formatShortWorkspaceId(workspaceId: string | null): string {
  if (!workspaceId) return "Pending session";
  return workspaceId.slice(0, 8);
}

export function formatOutputFormatLabel(format: AgentOutputType): string {
  switch (format) {
    case "spreadsheet":
      return "Excel (.xlsx)";
    case "markdown":
      return "Markdown Report";
    default:
      return "Custom Output";
  }
}

export function formatRelativeOrShortDate(isoString: string | null): string {
  if (!isoString) return "Unavailable";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return "Unavailable";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatDurationMs(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return "Unavailable";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  const seconds = durationMs / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remSeconds = Math.round(seconds % 60);
  return `${minutes}m ${remSeconds}s`;
}

export function computeActualDurationMs(
  startedAt: string | null,
  completedAt: string | null
): number | null {
  if (!startedAt || !completedAt) return null;
  const start = new Date(startedAt).getTime();
  const end = new Date(completedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }
  return end - start;
}

export function truncateSummaryText(text: string, maxLength = 120): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return "No task summary recorded.";
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}
