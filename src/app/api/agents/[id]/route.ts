import { updateCustomAgentForSession } from "@/lib/agents/agent-service";
import {
  handleStudioApiError,
  jsonNoCache,
  parseJsonBody,
  requireAuthenticatedDemoOwner,
} from "@/lib/agents/api-helpers";
import { mapAgentRecordToStudioState } from "@/lib/agents/configuration-schema";
import { getAgentForOwner } from "@/lib/database/agents";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveConfiguredGeminiModelId } from "@/templates/scholarship-discovery/template";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuthenticatedDemoOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      return jsonNoCache(
        {
          error: "Agent identifier is invalid.",
          code: "VALIDATION_ERROR",
        },
        400
      );
    }

    const client = createServerSupabaseClient();
    const record = await getAgentForOwner(client, auth.ownerId, id);
    if (!record) {
      return jsonNoCache(
        {
          error: "Agent was not found in your workspace.",
          code: "NOT_FOUND",
        },
        404
      );
    }

    const defaultModelId = resolveConfiguredGeminiModelId();
    return jsonNoCache(
      {
        agent: mapAgentRecordToStudioState(record, defaultModelId),
      },
      200
    );
  } catch (error) {
    return handleStudioApiError(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuthenticatedDemoOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const { id } = await context.params;
    const client = createServerSupabaseClient();
    const updated = await updateCustomAgentForSession(
      client,
      auth.ownerId,
      id,
      parsedBody.body
    );

    const defaultModelId = resolveConfiguredGeminiModelId();
    return jsonNoCache(
      {
        agent: mapAgentRecordToStudioState(updated, defaultModelId),
      },
      200
    );
  } catch (error) {
    return handleStudioApiError(error);
  }
}
