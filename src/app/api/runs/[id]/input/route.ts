import {
  handleRunApiError,
  parseBoundedJsonBody,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";
import { submitWorkspaceRunInput } from "@/lib/runs/run-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const parsedBody = await parseBoundedJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const { id } = await context.params;
    const run = await submitWorkspaceRunInput(
      auth.ownerId,
      id,
      parsedBody.body
    );
    return runJsonNoCache({ run }, 200);
  } catch (error) {
    return handleRunApiError(error);
  }
}
