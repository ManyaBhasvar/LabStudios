import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { DatabaseError } from "@/lib/database/errors";
import { EnvironmentConfigurationError } from "@/lib/env/server";
import { MAX_RUN_API_BODY_BYTES } from "@/lib/runs/schemas";
import {
  DEMO_SESSION_COOKIE_NAME,
  applySessionNoCacheHeaders,
  validateRequestOrigin,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";

export class AgentRunValidationError extends Error {
  readonly statusCode: number;
  readonly fieldErrors: Record<string, string[]>;

  constructor(
    message: string,
    fieldErrors: Record<string, string[]> = {},
    statusCode = 400
  ) {
    super(message);
    this.name = "AgentRunValidationError";
    this.fieldErrors = fieldErrors;
    this.statusCode = statusCode;
  }
}

export function runJsonNoCache<T>(body: T, status: number): NextResponse<T> {
  const response = NextResponse.json(body, { status });
  applySessionNoCacheHeaders(response.headers);
  return response;
}

export async function requireAuthenticatedRunOwner(request: Request): Promise<
  | { ok: true; ownerId: string; rawToken: string }
  | { ok: false; response: NextResponse }
> {
  const originCheck = validateRequestOrigin(request);
  if (!originCheck.ok) {
    return {
      ok: false,
      response: runJsonNoCache(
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
  if (!verification.valid || !rawToken) {
    return {
      ok: false,
      response: runJsonNoCache(
        {
          error:
            "A valid demo workspace session is required. Reload the workspace to initialize your session.",
          code: "UNAUTHORIZED_SESSION",
        },
        401
      ),
    };
  }

  return {
    ok: true,
    ownerId: verification.session.ownerId,
    rawToken,
  };
}

export async function parseBoundedJsonBody(request: Request): Promise<
  | { ok: true; body: unknown }
  | { ok: false; response: NextResponse }
> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_RUN_API_BODY_BYTES) {
      return {
        ok: false,
        response: runJsonNoCache(
          {
            error: "Request payload exceeds the maximum allowed size.",
            code: "PAYLOAD_TOO_LARGE",
          },
          413
        ),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: runJsonNoCache(
        {
          error: "Unable to read request body.",
          code: "INVALID_BODY",
        },
        400
      ),
    };
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_RUN_API_BODY_BYTES) {
    return {
      ok: false,
      response: runJsonNoCache(
        {
          error: "Request payload exceeds the maximum allowed size.",
          code: "PAYLOAD_TOO_LARGE",
        },
        413
      ),
    };
  }

  if (rawText.trim().length === 0) {
    return { ok: true, body: {} };
  }

  try {
    return { ok: true, body: JSON.parse(rawText) };
  } catch {
    return {
      ok: false,
      response: runJsonNoCache(
        {
          error: "Request body must be valid JSON.",
          code: "INVALID_JSON",
        },
        400
      ),
    };
  }
}

export function handleRunApiError(error: unknown): NextResponse {
  if (error instanceof AgentRunValidationError) {
    return runJsonNoCache(
      {
        error: error.message,
        code: "VALIDATION_ERROR",
        fieldErrors: error.fieldErrors,
      },
      error.statusCode
    );
  }

  if (error instanceof DatabaseError) {
    return runJsonNoCache(
      {
        error: error.message,
        code: error.code,
      },
      error.statusCode
    );
  }

  if (error instanceof EnvironmentConfigurationError) {
    return runJsonNoCache(
      {
        error: "Server workspace configuration is incomplete.",
        code: "CONFIGURATION_ERROR",
      },
      503
    );
  }

  return runJsonNoCache(
    {
      error: "Unable to process execution request safely right now.",
      code: "INTERNAL_ERROR",
    },
    500
  );
}
