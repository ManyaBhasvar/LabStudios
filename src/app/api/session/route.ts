import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { EnvironmentConfigurationError } from "@/lib/env/server";
import {
  DEMO_SESSION_COOKIE_NAME,
  applySessionNoCacheHeaders,
  buildDemoSessionCookieOptions,
  createSignedDemoSession,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const existingToken = cookieStore.get(DEMO_SESSION_COOKIE_NAME)?.value;
    const verification = await verifySignedDemoSession(existingToken);

    if (verification.valid) {
      const response = NextResponse.json(
        {
          initialized: true,
          workspaceId: verification.session.ownerId,
          expiresAt: new Date(
            verification.session.expiresAt * 1000
          ).toISOString(),
        },
        { status: 200 }
      );
      applySessionNoCacheHeaders(response.headers);
      return response;
    }

    const { token, session } = await createSignedDemoSession();
    const response = NextResponse.json(
      {
        initialized: true,
        workspaceId: session.ownerId,
        expiresAt: new Date(session.expiresAt * 1000).toISOString(),
      },
      { status: 200 }
    );
    response.cookies.set(
      DEMO_SESSION_COOKIE_NAME,
      token,
      buildDemoSessionCookieOptions()
    );
    applySessionNoCacheHeaders(response.headers);
    return response;
  } catch (error) {
    const isConfigError = error instanceof EnvironmentConfigurationError;
    const response = NextResponse.json(
      {
        initialized: false,
        error: isConfigError
          ? "Demo session configuration is incomplete."
          : "Unable to initialize demo session.",
      },
      { status: isConfigError ? 503 : 500 }
    );
    applySessionNoCacheHeaders(response.headers);
    return response;
  }
}
