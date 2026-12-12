import {
  AgentRunValidationError,
  handleRunApiError,
  requireAuthenticatedRunOwner,
  runJsonNoCache,
} from "@/lib/runs/api-helpers";
import { listRunEventsIncrementalForOwner } from "@/lib/runs/run-read-model";
import { createServerSupabaseClient } from "@/lib/supabase/server";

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
    const url = new URL(request.url);
    const rawAfter = url.searchParams.get("afterSequence");
    let afterSequence: number | undefined;
    if (rawAfter !== null && rawAfter.trim().length > 0) {
      const parsed = Number(rawAfter);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new AgentRunValidationError(
          "afterSequence must be a non-negative integer."
        );
      }
      afterSequence = parsed;
    }

    const client = createServerSupabaseClient();
    const events = await listRunEventsIncrementalForOwner(
      client,
      auth.ownerId,
      id,
      afterSequence
    );

    return runJsonNoCache({ events }, 200);
  } catch (error) {
    return handleRunApiError(error);
  }
}
