import {
  AgentRunValidationError,
  handleRunApiError,
  parseBoundedJsonBody,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";
import { listRunHistoryForOwner } from "@/lib/runs/history-read-model";
import {
  createWorkspaceRun,
  listWorkspaceRunsForOwner,
} from "@/lib/runs/run-service";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { runStatusSchema } from "@/types/run";

export async function GET(request: Request) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const url = new URL(request.url);
    if (url.searchParams.get("view") === "history") {
      const rawAgentId = url.searchParams.get("agentId")?.trim() || undefined;
      const rawStatus = url.searchParams.get("status")?.trim() || undefined;
      const rawSearch = url.searchParams.get("search")?.trim() || undefined;
      const rawLimit = url.searchParams.get("limit");
      const rawOffset = url.searchParams.get("offset");

      let statusFilter: ReturnType<typeof runStatusSchema.parse> | "all" = "all";
      if (rawStatus && rawStatus !== "all") {
        const parsedStatus = runStatusSchema.safeParse(rawStatus);
        if (!parsedStatus.success) {
          throw new AgentRunValidationError("Invalid status filter value.");
        }
        statusFilter = parsedStatus.data;
      }

      const limit =
        rawLimit !== null && /^\d+$/.test(rawLimit) ? Number(rawLimit) : 20;
      const offset =
        rawOffset !== null && /^\d+$/.test(rawOffset) ? Number(rawOffset) : 0;

      const client = createServerSupabaseClient();
      const history = await listRunHistoryForOwner(client, auth.ownerId, {
        agentId: rawAgentId,
        status: statusFilter,
        search: rawSearch,
        limit,
        offset,
      });

      return runJsonNoCache(history, 200);
    }

    const agentId = url.searchParams.get("agentId")?.trim() || undefined;
    const runs = await listWorkspaceRunsForOwner(auth.ownerId, agentId);

    return runJsonNoCache({ runs }, 200);
  } catch (error) {
    return handleRunApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const parsedBody = await parseBoundedJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const result = await createWorkspaceRun(auth.ownerId, parsedBody.body);
    return runJsonNoCache(
      {
        deduplicated: !result.created,
        run: result.run,
      },
      result.created ? 201 : 200
    );
  } catch (error) {
    return handleRunApiError(error);
  }
}
