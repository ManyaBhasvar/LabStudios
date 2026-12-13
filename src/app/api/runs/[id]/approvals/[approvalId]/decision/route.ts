import { resolveRunApprovalForOwner } from "@/lib/approvals/approval-api-service";
import {
  handleRunApiError,
  parseBoundedJsonBody,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; approvalId: string }> }
) {
  try {
    const auth = await requireAuthenticatedRunOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const bodyRes = await parseBoundedJsonBody(request);
    if (!bodyRes.ok) {
      return bodyRes.response;
    }

    const { id, approvalId } = await context.params;
    const outcome = await resolveRunApprovalForOwner({
      ownerId: auth.ownerId,
      runId: id,
      approvalId,
      rawPayload: bodyRes.body,
      httpRequest: request,
      signedSessionToken: auth.rawToken,
    });

    return runJsonNoCache(outcome, 200);
  } catch (error) {
    return handleRunApiError(error);
  }
}
