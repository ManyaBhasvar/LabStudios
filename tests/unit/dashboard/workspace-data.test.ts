import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildWorkspaceDashboardDataFromRecords } from "@/lib/dashboard/aggregation";
import {
  ZERO_DASHBOARD_STATS,
  computeActualDurationMs,
  formatDurationMs,
  formatOutputFormatLabel,
  formatShortWorkspaceId,
  getRunStatusMeta,
  truncateSummaryText,
} from "@/lib/dashboard/formatters";
import { listAgentTemplates } from "@/templates/registry";
import { RUN_STATUSES } from "@/types/run";

describe("Dashboard Aggregation & Presentation Helpers", () => {
  const OWNER_A = crypto.randomUUID();
  const OWNER_B = crypto.randomUUID();

  it("computes owner-scoped statistics, excludes other owners and deleted artifacts, and preserves ordering", () => {
    const agentA1 = crypto.randomUUID();
    const agentB1 = crypto.randomUUID();
    const runA1 = crypto.randomUUID();
    const runA2 = crypto.randomUUID();
    const runB1 = crypto.randomUUID();

    const result = buildWorkspaceDashboardDataFromRecords({
      ownerId: OWNER_A,
      sessionExpiresAt: "2026-12-20T00:00:00.000Z",
      agents: [
        {
          id: agentA1,
          owner_id: OWNER_A,
          name: "Scholarship Scout",
          description: "Researches Merit Scholarships",
          output_format: { type: "spreadsheet" },
          enabled_tools: ["read_knowledge", "web_search", "read_webpage", "generate_spreadsheet"],
          template_id: "scholarship-discovery",
          definition_version: 2,
          created_at: "2026-12-10T10:00:00.000Z",
          updated_at: "2026-12-12T10:00:00.000Z",
        },
        {
          id: agentB1,
          owner_id: OWNER_B,
          name: "Other Visitor Private Agent",
          description: "Should never leak to Owner A",
          output_format: { type: "markdown" },
          enabled_tools: ["read_knowledge"],
          template_id: null,
          definition_version: 1,
          created_at: "2026-12-12T08:00:00.000Z",
          updated_at: "2026-12-12T11:00:00.000Z",
        },
      ],
      runs: [
        {
          id: runA1,
          owner_id: OWNER_A,
          agent_id: agentA1,
          user_request: "Find Class 11 Science scholarships in Gujarat",
          status: "completed",
          current_stage: "finalizing",
          started_at: "2026-12-12T09:00:00.000Z",
          completed_at: "2026-12-12T09:00:25.500Z",
          created_at: "2026-12-12T09:00:00.000Z",
        },
        {
          id: runA2,
          owner_id: OWNER_A,
          agent_id: agentA1,
          user_request: "Check pending run",
          status: "awaiting_approval",
          current_stage: "evaluating",
          started_at: "2026-12-12T10:00:00.000Z",
          completed_at: null,
          created_at: "2026-12-12T10:00:00.000Z",
        },
        {
          id: runB1,
          owner_id: OWNER_B,
          agent_id: agentB1,
          user_request: "Private Owner B task",
          status: "completed",
          current_stage: "finalizing",
          started_at: "2026-12-12T10:00:00.000Z",
          completed_at: "2026-12-12T10:01:00.000Z",
          created_at: "2026-12-12T10:05:00.000Z",
        },
      ],
      artifacts: [
        { id: crypto.randomUUID(), owner_id: OWNER_A, run_id: runA1, status: "ready" },
        { id: crypto.randomUUID(), owner_id: OWNER_A, run_id: runA1, status: "deleted" },
        { id: crypto.randomUUID(), owner_id: OWNER_A, run_id: runA2, status: "failed" },
        { id: crypto.randomUUID(), owner_id: OWNER_B, run_id: runB1, status: "ready" },
      ],
    });

    expect(result.status).toBe("ready");
    expect(result.workspaceId).toBe(OWNER_A);
    expect(result.stats).toEqual({
      totalAgents: 1,
      totalRuns: 2,
      completedRuns: 1,
      availableArtifacts: 1,
    });
    expect(result.recentAgents).toHaveLength(1);
    expect(result.recentAgents[0].name).toBe("Scholarship Scout");
    expect(result.recentActivity).toHaveLength(2);
    expect(result.recentActivity[0].id).toBe(runA2);
    expect(result.recentActivity[0].durationMs).toBeNull();
    expect(result.recentActivity[1].id).toBe(runA1);
    expect(result.recentActivity[1].durationMs).toBe(25_500);
    expect(result.recentActivity[1].availableArtifactCount).toBe(1);
  });

  it("handles empty datasets cleanly with zero stats", () => {
    const result = buildWorkspaceDashboardDataFromRecords({
      ownerId: OWNER_A,
      sessionExpiresAt: null,
      agents: [],
      runs: [],
      artifacts: [],
    });

    expect(result.stats).toEqual(ZERO_DASHBOARD_STATS);
    expect(result.recentAgents).toEqual([]);
    expect(result.allAgents).toEqual([]);
    expect(result.recentActivity).toEqual([]);
  });

  it("provides accessible non-color labels and metadata for all supported RunStatus values", () => {
    for (const status of RUN_STATUSES) {
      const meta = getRunStatusMeta(status);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(0);
    }
  });

  it("formats durations, dates, output types, and workspace IDs honestly", () => {
    expect(computeActualDurationMs(null, "2026-12-12T00:00:00Z")).toBeNull();
    expect(
      computeActualDurationMs("2026-12-12T00:00:10Z", "2026-12-12T00:00:05Z")
    ).toBeNull();
    expect(formatDurationMs(null)).toBe("Unavailable");
    expect(formatDurationMs(850)).toBe("850ms");
    expect(formatDurationMs(12_400)).toBe("12.4s");
    expect(formatDurationMs(125_000)).toBe("2m 5s");
    expect(formatOutputFormatLabel("spreadsheet")).toBe("Excel (.xlsx)");
    expect(formatOutputFormatLabel("markdown")).toBe("Markdown Report");
    expect(formatShortWorkspaceId(null)).toBe("Pending session");
    expect(formatShortWorkspaceId("abcdef12-3456-7890-abcd-123456789012")).toBe(
      "abcdef12"
    );
    expect(truncateSummaryText("   ")).toBe("No task summary recorded.");
  });

  it("exposes registered Scholarship Discovery Agent from actual template registry", () => {
    const templates = listAgentTemplates();
    const scholarship = templates.find((t) => t.id === "scholarship-discovery");
    expect(scholarship).toBeDefined();
    expect(scholarship?.name).toBe("Scholarship Discovery Agent");
    expect(scholarship?.allowDestructiveActions).toBe(false);
  });
});
