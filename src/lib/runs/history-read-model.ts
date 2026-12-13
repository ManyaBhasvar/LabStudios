import "server-only";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { VerificationStatus } from "@/core/verification/schemas";
import {
  computeActualDurationMs,
  truncateSummaryText,
  type AgentOutputType,
} from "@/lib/dashboard/formatters";
import { assertValidOwnerId } from "@/lib/database/ownership";
import {
  DEMO_SESSION_COOKIE_NAME,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { ArtifactRecord } from "@/types/artifact";
import type { RunRecord, RunStatus } from "@/types/run";

export interface RunHistoryAgentOption {
  id: string;
  name: string;
  outputFormat: AgentOutputType;
}

export interface RunHistoryEntryDto {
  id: string;
  agentId: string;
  agentName: string;
  agentDeleted: boolean;
  outputFormat: AgentOutputType;
  objectiveSummary: string;
  status: RunStatus;
  currentStage: string;
  totalSteps: number;
  harnessConfigVersion: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  availableArtifactCount: number;
  deletedArtifactCount: number;
  verificationStatus: VerificationStatus | null;
}

export interface RunHistoryFilterParams {
  agentId?: string;
  status?: RunStatus | "all";
  search?: string;
  limit?: number;
  offset?: number;
}

export interface RunHistoryPageData {
  status: "ready" | "uninitialized" | "error";
  items: RunHistoryEntryDto[];
  totalMatchingRuns: number;
  totalOwnerRuns: number;
  hasMore: boolean;
  agents: RunHistoryAgentOption[];
  appliedFilters: {
    agentId: string | "all";
    status: RunStatus | "all";
    search: string;
    limit: number;
    offset: number;
  };
  errorMessage: string | null;
}

export type RawHistoryAgentRow = {
  id: string;
  owner_id: string;
  name: string;
  output_format: Record<string, unknown> | null;
};

export type RawHistoryRunRow = Pick<
  RunRecord,
  | "id"
  | "owner_id"
  | "agent_id"
  | "agent_definition_snapshot"
  | "user_request"
  | "status"
  | "current_stage"
  | "total_steps"
  | "harness_config_version"
  | "verification_report"
  | "started_at"
  | "completed_at"
  | "created_at"
  | "updated_at"
>;

export type RawHistoryArtifactRow = Pick<
  ArtifactRecord,
  "id" | "owner_id" | "run_id" | "status"
>;

function extractOutputType(
  outputFormat: Record<string, unknown> | null | undefined
): AgentOutputType {
  const t = outputFormat?.type;
  if (t === "spreadsheet") return "spreadsheet";
  if (t === "markdown") return "markdown";
  return "unknown";
}

function extractSnapshotAgentName(snapshot: Record<string, unknown> | null): string | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  return typeof snapshot.name === "string" && snapshot.name.trim().length > 0
    ? snapshot.name.trim()
    : null;
}

function extractSnapshotOutputType(
  snapshot: Record<string, unknown> | null
): AgentOutputType {
  if (!snapshot || typeof snapshot !== "object") return "unknown";
  const fmt = snapshot.output_format as Record<string, unknown> | null | undefined;
  return extractOutputType(fmt);
}

function extractVerificationStatus(
  report: Record<string, unknown> | null | undefined
): VerificationStatus | null {
  if (!report || typeof report !== "object") return null;
  const s = report.status;
  if (
    s === "verified" ||
    s === "partially_verified" ||
    s === "unverified" ||
    s === "contradicted" ||
    s === "unknown" ||
    s === "requires_review"
  ) {
    return s;
  }
  return null;
}

export function buildRunHistoryFromRecords(params: {
  ownerId: string;
  agents: readonly RawHistoryAgentRow[];
  runs: readonly RawHistoryRunRow[];
  artifacts: readonly RawHistoryArtifactRow[];
  filters?: RunHistoryFilterParams;
}): RunHistoryPageData {
  const { ownerId, agents, runs, artifacts, filters = {} } = params;
  const ownerAgents = agents.filter((a) => a.owner_id === ownerId);
  const ownerRuns = runs.filter((r) => r.owner_id === ownerId);
  const ownerArtifacts = artifacts.filter((art) => art.owner_id === ownerId);

  const agentById = new Map<string, RawHistoryAgentRow>();
  for (const agent of ownerAgents) {
    agentById.set(agent.id, agent);
  }

  const readyCountByRun = new Map<string, number>();
  const deletedCountByRun = new Map<string, number>();
  for (const art of ownerArtifacts) {
    if (art.status === "ready") {
      readyCountByRun.set(art.run_id, (readyCountByRun.get(art.run_id) ?? 0) + 1);
    } else if (art.status === "deleted") {
      deletedCountByRun.set(
        art.run_id,
        (deletedCountByRun.get(art.run_id) ?? 0) + 1
      );
    }
  }

  const normalizedAgentFilter =
    filters.agentId && filters.agentId !== "all" ? filters.agentId : "all";
  const normalizedStatusFilter = filters.status ?? "all";
  const normalizedSearch = (filters.search ?? "").trim();
  const searchLower = normalizedSearch.toLowerCase();
  const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
  const offset = Math.max(filters.offset ?? 0, 0);

  // Order deterministically newest first.
  const sortedOwnerRuns = [...ownerRuns].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );

  // Project each historical run preserving immutable snapshot identity & metadata.
  const allProjected: RunHistoryEntryDto[] = sortedOwnerRuns.map((run) => {
    const snapshotName = extractSnapshotAgentName(run.agent_definition_snapshot);
    const liveAgent = agentById.get(run.agent_id);
    const agentName = snapshotName ?? liveAgent?.name ?? "Agent Run";
    const snapshotFormat = extractSnapshotOutputType(run.agent_definition_snapshot);
    const outputFormat =
      snapshotFormat !== "unknown"
        ? snapshotFormat
        : extractOutputType(liveAgent?.output_format);

    return {
      id: run.id,
      agentId: run.agent_id,
      agentName,
      agentDeleted: !liveAgent,
      outputFormat,
      objectiveSummary: truncateSummaryText(run.user_request, 140),
      status: run.status,
      currentStage: run.current_stage,
      totalSteps: run.total_steps,
      harnessConfigVersion: run.harness_config_version,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
      startedAt: run.started_at,
      completedAt: run.completed_at,
      durationMs: computeActualDurationMs(run.started_at, run.completed_at),
      availableArtifactCount: readyCountByRun.get(run.id) ?? 0,
      deletedArtifactCount: deletedCountByRun.get(run.id) ?? 0,
      verificationStatus: extractVerificationStatus(run.verification_report),
    };
  });

  const matching = allProjected.filter((entry) => {
    if (normalizedAgentFilter !== "all" && entry.agentId !== normalizedAgentFilter) {
      return false;
    }
    if (normalizedStatusFilter !== "all" && entry.status !== normalizedStatusFilter) {
      return false;
    }
    if (searchLower.length > 0) {
      const hay =
        `${entry.agentName} ${entry.objectiveSummary}`.toLowerCase();
      if (!hay.includes(searchLower)) {
        return false;
      }
    }
    return true;
  });

  const paged = matching.slice(offset, offset + limit);

  const agentOptions: RunHistoryAgentOption[] = [...ownerAgents]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({
      id: a.id,
      name: a.name,
      outputFormat: extractOutputType(a.output_format),
    }));

  return {
    status: "ready",
    items: paged,
    totalMatchingRuns: matching.length,
    totalOwnerRuns: allProjected.length,
    hasMore: offset + paged.length < matching.length,
    agents: agentOptions,
    appliedFilters: {
      agentId: normalizedAgentFilter,
      status: normalizedStatusFilter,
      search: normalizedSearch,
      limit,
      offset,
    },
    errorMessage: null,
  };
}

export async function listRunHistoryForOwner(
  client: SupabaseClient,
  ownerId: string,
  filters: RunHistoryFilterParams = {}
): Promise<RunHistoryPageData> {
  const validOwnerId = assertValidOwnerId(ownerId);

  const [agentsRes, runsRes, artifactsRes] = await Promise.all([
    client
      .from("agents")
      .select("id, owner_id, name, output_format")
      .eq("owner_id", validOwnerId)
      .order("updated_at", { ascending: false })
      .limit(200),
    client
      .from("runs")
      .select(
        "id, owner_id, agent_id, agent_definition_snapshot, user_request, status, current_stage, total_steps, harness_config_version, verification_report, started_at, completed_at, created_at, updated_at"
      )
      .eq("owner_id", validOwnerId)
      .order("created_at", { ascending: false })
      .limit(300),
    client
      .from("artifacts")
      .select("id, owner_id, run_id, status")
      .eq("owner_id", validOwnerId)
      .limit(500),
  ]);

  if (agentsRes.error || runsRes.error || artifactsRes.error) {
    return {
      status: "error",
      items: [],
      totalMatchingRuns: 0,
      totalOwnerRuns: 0,
      hasMore: false,
      agents: [],
      appliedFilters: {
        agentId: filters.agentId ?? "all",
        status: filters.status ?? "all",
        search: (filters.search ?? "").trim(),
        limit: Math.min(Math.max(filters.limit ?? 20, 1), 100),
        offset: Math.max(filters.offset ?? 0, 0),
      },
      errorMessage:
        "Unable to load historical agent runs from the database right now.",
    };
  }

  return buildRunHistoryFromRecords({
    ownerId: validOwnerId,
    agents: (agentsRes.data ?? []) as RawHistoryAgentRow[],
    runs: (runsRes.data ?? []) as RawHistoryRunRow[],
    artifacts: (artifactsRes.data ?? []) as RawHistoryArtifactRow[],
    filters,
  });
}

export async function loadRunHistoryForSession(
  filters: RunHistoryFilterParams = {}
): Promise<RunHistoryPageData> {
  try {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value;
    const verification = await verifySignedDemoSession(rawToken);
    if (!verification.valid) {
      return {
        status: "uninitialized",
        items: [],
        totalMatchingRuns: 0,
        totalOwnerRuns: 0,
        hasMore: false,
        agents: [],
        appliedFilters: {
          agentId: filters.agentId ?? "all",
          status: filters.status ?? "all",
          search: (filters.search ?? "").trim(),
          limit: Math.min(Math.max(filters.limit ?? 20, 1), 100),
          offset: Math.max(filters.offset ?? 0, 0),
        },
        errorMessage: null,
      };
    }

    const client = createServerSupabaseClient();
    return await listRunHistoryForOwner(
      client,
      verification.session.ownerId,
      filters
    );
  } catch {
    return {
      status: "error",
      items: [],
      totalMatchingRuns: 0,
      totalOwnerRuns: 0,
      hasMore: false,
      agents: [],
      appliedFilters: {
        agentId: filters.agentId ?? "all",
        status: filters.status ?? "all",
        search: (filters.search ?? "").trim(),
        limit: Math.min(Math.max(filters.limit ?? 20, 1), 100),
        offset: Math.max(filters.offset ?? 0, 0),
      },
      errorMessage:
        "Unable to load historical agent runs from the database right now.",
    };
  }
}
