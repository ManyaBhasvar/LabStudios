import { listRunApprovalsForOwner } from "@/lib/approvals/approval-api-service";
import {
  handleRunApiError,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { id } = await context.params;
    const approvals = await listRunApprovalsForOwner(auth.ownerId, id);
    return runJsonNoCache({ approvals }, 200);
  } catch (error) {
    return handleRunApiError(error);
  }
}
