import { describe, expect, it } from "vitest";
import {
  applySessionNoCacheHeaders,
  buildDemoSessionCookieOptions,
  createSignedDemoSession,
  validateRequestOrigin,
  verifySignedDemoSession,
} from "@/lib/session/demo-session";

const TEST_SECRET = "test-demo-session-secret-0123456789abcdef";

describe("demo-session", () => {
  it("creates a signed session with a valid UUID ownerId and verifies it", async () => {
    const nowMs = 1_700_000_000_000;
    const { token, session } = await createSignedDemoSession({
      nowMs,
      secret: TEST_SECRET,
    });

    expect(session.ownerId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );

    const verified = await verifySignedDemoSession(token, {
      nowMs: nowMs + 10_000,
      secret: TEST_SECRET,
    });

    expect(verified).toEqual({
      valid: true,
      session,
    });
  });

  it("generates isolated ownerIds across distinct sessions", async () => {
    const first = await createSignedDemoSession({ secret: TEST_SECRET });
    const second = await createSignedDemoSession({ secret: TEST_SECRET });
    expect(first.session.ownerId).not.toBe(second.session.ownerId);
    expect(first.token).not.toBe(second.token);
  });

  it("rejects expired sessions", async () => {
    const nowMs = 1_700_000_000_000;
    const { token } = await createSignedDemoSession({
      nowMs,
      ttlSeconds: 60,
      secret: TEST_SECRET,
    });

    const verified = await verifySignedDemoSession(token, {
      nowMs: nowMs + 61_000,
      secret: TEST_SECRET,
    });

    expect(verified).toEqual({ valid: false, reason: "expired" });
  });

  it("rejects forged payloads, tampered signatures, and wrong secrets", async () => {
    const { token } = await createSignedDemoSession({ secret: TEST_SECRET });
    const [payloadSeg, sigSeg] = token.split(".");

    const forgedPayload = Buffer.from(
      JSON.stringify({
        ownerId: "00000000-0000-4000-8000-000000000000",
        issuedAt: 1_700_000_000,
        expiresAt: 1_900_000_000,
      })
    )
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");

    expect(
      await verifySignedDemoSession(`${forgedPayload}.${sigSeg}`, {
        secret: TEST_SECRET,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });

    const flippedChar = sigSeg[0] === "a" ? "b" : "a";
    expect(
      await verifySignedDemoSession(
        `${payloadSeg}.${flippedChar}${sigSeg.slice(1)}`,
        { secret: TEST_SECRET }
      )
    ).toEqual({ valid: false, reason: "invalid_signature" });

    expect(
      await verifySignedDemoSession(token, {
        secret: "another-secret-0123456789abcdef0123456789",
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });

    expect(
      await verifySignedDemoSession("not-a-valid-token", { secret: TEST_SECRET })
    ).toEqual({ valid: false, reason: "malformed" });

    expect(
      await verifySignedDemoSession(undefined, { secret: TEST_SECRET })
    ).toEqual({ valid: false, reason: "missing" });
  });

  it("builds secure HttpOnly cookie attributes and private no-store headers", () => {
    const prodOptions = buildDemoSessionCookieOptions(1_700_000_000_000, true);
    expect(prodOptions.httpOnly).toBe(true);
    expect(prodOptions.secure).toBe(true);
    expect(prodOptions.sameSite).toBe("lax");
    expect(prodOptions.path).toBe("/");

    const devOptions = buildDemoSessionCookieOptions(1_700_000_000_000, false);
    expect(devOptions.secure).toBe(false);

    const headers = new Headers();
    applySessionNoCacheHeaders(headers);
    expect(headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(headers.get("Vary")).toBe("Cookie");
  });

  it("validates request origins for state-changing HTTP methods", () => {
    const allowedPost = new Request("http://localhost:3000/api/agents", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "http://localhost:3000",
      },
    });
    expect(validateRequestOrigin(allowedPost)).toEqual({ ok: true });

    const crossOriginPost = new Request("http://localhost:3000/api/agents", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "https://evil.example.com",
      },
    });
    expect(validateRequestOrigin(crossOriginPost).ok).toBe(false);

    const missingOriginPost = new Request("http://localhost:3000/api/agents", {
      method: "POST",
      headers: {
        host: "localhost:3000",
      },
    });
    expect(validateRequestOrigin(missingOriginPost).ok).toBe(false);

    const getReq = new Request("http://localhost:3000/api/session", {
      method: "GET",
    });
    expect(validateRequestOrigin(getReq)).toEqual({ ok: true });
  });
});
