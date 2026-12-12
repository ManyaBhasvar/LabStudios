import {
  handleRunApiError,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";
import { advanceWorkspaceRun } from "@/lib/runs/run-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { id } = await context.params;
    const result = await advanceWorkspaceRun(auth.ownerId, id);
    return runJsonNoCache(result, 200);
  } catch (error) {
    return handleRunApiError(error);
  }
}
