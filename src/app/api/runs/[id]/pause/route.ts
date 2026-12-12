import {
  handleRunApiError,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";
import { pauseWorkspaceRun } from "@/lib/runs/run-service";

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
    const run = await pauseWorkspaceRun(auth.ownerId, id);
    return runJsonNoCache({ run }, 200);
  } catch (error) {
    return handleRunApiError(error);
  }
}
