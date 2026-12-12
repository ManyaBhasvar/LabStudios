import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { AgentStudioValidationError } from "@/lib/agents/agent-service";
import { DatabaseError } from "@/lib/database/errors";
import { EnvironmentConfigurationError } from "@/lib/env/server";
import {
  DEMO_SESSION_COOKIE_NAME,
  applySessionNoCacheHeaders,
  validateRequestOrigin,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";

export function jsonNoCache<T>(body: T, status: number): NextResponse<T> {
  const response = NextResponse.json(body, { status });
  applySessionNoCacheHeaders(response.headers);
  return response;
}

export async function requireAuthenticatedDemoOwner(request: Request): Promise<
  | { ok: true; ownerId: string }
  | { ok: false; response: NextResponse }
> {
  const originCheck = validateRequestOrigin(request);
  if (!originCheck.ok) {
    return {
      ok: false,
      response: jsonNoCache(
        {
          error: originCheck.reason,
          code: "FORBIDDEN_ORIGIN",
        },
        403
      ),
    };
  }

  const cookieStore = await cookies();
  const rawToken = cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value;
  const verification = await verifySignedDemoSession(rawToken);
  if (!verification.valid) {
    return {
      ok: false,
      response: jsonNoCache(
        {
          error:
            "A valid demo workspace session is required. Refresh the page to initialize your workspace.",
          code: "UNAUTHORIZED_SESSION",
        },
        401
      ),
    };
  }

  return {
    ok: true,
    ownerId: verification.session.ownerId,
  };
}

export async function parseJsonBody(request: Request): Promise<
  | { ok: true; body: unknown }
  | { ok: false; response: NextResponse }
> {
  try {
    const body = await request.json();
    return { ok: true, body };
  } catch {
    return {
      ok: false,
      response: jsonNoCache(
        {
          error: "Request body must be valid JSON.",
          code: "INVALID_JSON",
        },
        400
      ),
    };
  }
}

export function handleStudioApiError(error: unknown): NextResponse {
  if (error instanceof AgentStudioValidationError) {
    return jsonNoCache(
      {
        error: error.message,
        code: "VALIDATION_ERROR",
        fieldErrors: error.fieldErrors,
      },
      error.statusCode
    );
  }

  if (error instanceof DatabaseError) {
    return jsonNoCache(
      {
        error: error.message,
        code: error.code,
      },
      error.statusCode
    );
  }

  if (error instanceof EnvironmentConfigurationError) {
    return jsonNoCache(
      {
        error: "Server workspace configuration is incomplete.",
        code: "CONFIGURATION_ERROR",
      },
      503
    );
  }

  return jsonNoCache(
    {
      error: "An unexpected error occurred while processing the agent request.",
      code: "INTERNAL_ERROR",
    },
    500
  );
}
