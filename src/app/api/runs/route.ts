import {
  handleRunApiError,
  parseBoundedJsonBody,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";
import {
  createWorkspaceRun,
  listWorkspaceRunsForOwner,
} from "@/lib/runs/run-service";

export async function GET(request: Request) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const url = new URL(request.url);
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
