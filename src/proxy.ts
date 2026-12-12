import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  DEMO_SESSION_COOKIE_NAME,
  applySessionNoCacheHeaders,
  buildDemoSessionCookieOptions,
  createSignedDemoSession,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";

export async function proxy(request: NextRequest) {
  const secret = process.env.DEMO_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    // Allow unconfigured local smoke checks to serve static landing page without fake fallback secrets.
    return NextResponse.next();
  }

  const existingToken = request.cookies.get(DEMO_SESSION_COOKIE_NAME)?.value;
  const verification = await verifySignedDemoSession(existingToken, { secret });

  if (verification.valid) {
    const response = NextResponse.next();
    applySessionNoCacheHeaders(response.headers);
    return response;
  }

  const { token } = await createSignedDemoSession({ secret });
  const response = NextResponse.next();
  response.cookies.set(
    DEMO_SESSION_COOKIE_NAME,
    token,
    buildDemoSessionCookieOptions()
  );
  applySessionNoCacheHeaders(response.headers);
  return response;
}

export const config = {
  matcher: [
    "/((?!api/health|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
