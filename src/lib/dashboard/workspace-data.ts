import "server-only";
import { cookies } from "next/headers";
import {
  buildWorkspaceDashboardDataFromRecords,
  type RawDashboardAgentRow,
  type RawDashboardArtifactRow,
  type RawDashboardRunRow,
} from "@/lib/dashboard/aggregation";
import {
  ZERO_DASHBOARD_STATS,
  type WorkspaceDashboardData,
} from "@/lib/dashboard/formatters";
import {
  DEMO_SESSION_COOKIE_NAME,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function loadCurrentDemoWorkspaceData(options?: {
  recentAgentLimit?: number;
  recentActivityLimit?: number;
}): Promise<WorkspaceDashboardData> {
  try {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value;
    const verification = await verifySignedDemoSession(rawToken);

    if (!verification.valid) {
      return {
        status: "uninitialized",
        workspaceId: null,
        sessionExpiresAt: null,
        stats: { ...ZERO_DASHBOARD_STATS },
        recentAgents: [],
        allAgents: [],
        recentActivity: [],
        errorMessage: null,
      };
    }

    const ownerId = verification.session.ownerId;
    const sessionExpiresAt = new Date(
      verification.session.expiresAt * 1000
    ).toISOString();

    const client = createServerSupabaseClient();

    const [agentsRes, runsRes, artifactsRes] = await Promise.all([
      client
        .from("agents")
        .select(
          "id, owner_id, name, description, output_format, enabled_tools, template_id, definition_version, created_at, updated_at"
        )
        .eq("owner_id", ownerId)
        .order("updated_at", { ascending: false })
        .limit(100),
      client
        .from("runs")
        .select(
          "id, owner_id, agent_id, user_request, status, current_stage, started_at, completed_at, created_at"
        )
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false })
        .limit(100),
      client
        .from("artifacts")
        .select("id, owner_id, run_id, status")
        .eq("owner_id", ownerId)
        .eq("status", "ready")
        .limit(250),
    ]);

    if (agentsRes.error || runsRes.error || artifactsRes.error) {
      return {
        status: "error",
        workspaceId: ownerId,
        sessionExpiresAt,
        stats: { ...ZERO_DASHBOARD_STATS },
        recentAgents: [],
        allAgents: [],
        recentActivity: [],
        errorMessage:
          "Unable to retrieve workspace records right now. Please try again shortly.",
      };
    }

    return buildWorkspaceDashboardDataFromRecords({
      ownerId,
      sessionExpiresAt,
      agents: (agentsRes.data ?? []) as RawDashboardAgentRow[],
      runs: (runsRes.data ?? []) as RawDashboardRunRow[],
      artifacts: (artifactsRes.data ?? []) as RawDashboardArtifactRow[],
      recentAgentLimit: options?.recentAgentLimit,
      recentActivityLimit: options?.recentActivityLimit,
    });
  } catch {
    return {
      status: "error",
      workspaceId: null,
      sessionExpiresAt: null,
      stats: { ...ZERO_DASHBOARD_STATS },
      recentAgents: [],
      allAgents: [],
      recentActivity: [],
      errorMessage:
        "Unable to retrieve workspace records right now. Please try again shortly.",
    };
  }
}
