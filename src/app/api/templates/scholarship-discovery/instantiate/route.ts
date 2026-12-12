import { instantiateScholarshipAgentForSession } from "@/lib/agents/agent-service";
import {
  handleStudioApiError,
  jsonNoCache,
  parseJsonBody,
  requireAuthenticatedDemoOwner,
} from "@/lib/agents/api-helpers";
import { mapAgentRecordToStudioState } from "@/lib/agents/configuration-schema";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveConfiguredGeminiModelId } from "@/templates/scholarship-discovery/template";

export async function POST(request: Request) {
  try {
    const auth = await requireAuthenticatedDemoOwner(request);
    if (!auth.ok) {
      return auth.response;
    }

    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const client = createServerSupabaseClient();
    const created = await instantiateScholarshipAgentForSession(
      client,
      auth.ownerId,
      parsedBody.body
    );

    const defaultModelId = resolveConfiguredGeminiModelId();
    return jsonNoCache(
      {
        agent: mapAgentRecordToStudioState(created, defaultModelId),
      },
      201
    );
  } catch (error) {
    return handleStudioApiError(error);
  }
}
