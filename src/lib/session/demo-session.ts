import "server-only";
import { z } from "zod";
import { parsePublicEnv } from "@/lib/env/public";
import { parseDemoSessionConfig } from "@/lib/env/server";

export const DEMO_SESSION_COOKIE_NAME = "das_demo_session";
export const DEMO_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const demoSessionPayloadSchema = z.object({
  ownerId: z.string().uuid(),
  issuedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
});

export type DemoSessionPayload = z.infer<typeof demoSessionPayloadSchema>;

export type DemoSessionVerificationResult =
  | { valid: true; session: DemoSessionPayload }
  | {
      valid: false;
      reason: "missing" | "malformed" | "invalid_signature" | "expired";
    };

export interface DemoSessionCookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  maxAge: number;
  expires: Date;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input.padEnd(input.length + ((4 - (input.length % 4)) % 4), "=");
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  try {
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(base64, "base64"));
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function signPayloadSegment(
  payloadSegment: string,
  secret: string
): Promise<Uint8Array> {
  const key = await importHmacKey(secret);
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    textEncoder.encode(payloadSegment)
  );
  return new Uint8Array(signatureBuffer);
}

export function createDemoOwnerId(): string {
  return crypto.randomUUID();
}

export function buildDemoSessionCookieOptions(
  nowMs: number = Date.now(),
  isProduction: boolean = process.env.NODE_ENV === "production",
  ttlSeconds: number = DEMO_SESSION_TTL_SECONDS
): DemoSessionCookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: ttlSeconds,
    expires: new Date(nowMs + ttlSeconds * 1000),
  };
}

export async function createSignedDemoSession(options?: {
  ownerId?: string;
  nowMs?: number;
  ttlSeconds?: number;
  secret?: string;
}): Promise<{ token: string; session: DemoSessionPayload }> {
  const secret = options?.secret ?? parseDemoSessionConfig().secret;
  const nowSeconds = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  const ttlSeconds = options?.ttlSeconds ?? DEMO_SESSION_TTL_SECONDS;
  const session: DemoSessionPayload = demoSessionPayloadSchema.parse({
    ownerId: options?.ownerId ?? createDemoOwnerId(),
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + ttlSeconds,
  });

  const payloadSegment = toBase64Url(
    textEncoder.encode(JSON.stringify(session))
  );
  const signatureBytes = await signPayloadSegment(payloadSegment, secret);
  const signatureSegment = toBase64Url(signatureBytes);

  return {
    token: `${payloadSegment}.${signatureSegment}`,
    session,
  };
}

export async function verifySignedDemoSession(
  token: string | undefined | null,
  options?: {
    nowMs?: number;
    secret?: string;
  }
): Promise<DemoSessionVerificationResult> {
  if (!token || token.trim().length === 0) {
    return { valid: false, reason: "missing" };
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: "malformed" };
  }

  const [payloadSegment, signatureSegment] = parts;
  const providedSig = fromBase64Url(signatureSegment);
  const payloadBytes = fromBase64Url(payloadSegment);
  if (!providedSig || !payloadBytes) {
    return { valid: false, reason: "malformed" };
  }

  const secret = options?.secret ?? parseDemoSessionConfig().secret;
  const expectedSig = await signPayloadSegment(payloadSegment, secret);
  if (!constantTimeEqual(providedSig, expectedSig)) {
    return { valid: false, reason: "invalid_signature" };
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return { valid: false, reason: "malformed" };
  }

  const parsed = demoSessionPayloadSchema.safeParse(rawJson);
  if (!parsed.success) {
    return { valid: false, reason: "malformed" };
  }

  const nowSeconds = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  if (parsed.data.expiresAt <= nowSeconds) {
    return { valid: false, reason: "expired" };
  }

  return { valid: true, session: parsed.data };
}

export function applySessionNoCacheHeaders(headers: Headers): void {
  headers.set("Cache-Control", "private, no-store, max-age=0");
  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Cookie");
  } else if (!existingVary.toLowerCase().includes("cookie")) {
    headers.set("Vary", `${existingVary}, Cookie`);
  }
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function validateRequestOrigin(
  request: Request,
  env: Record<string, string | undefined> = process.env
): { ok: true } | { ok: false; reason: string } {
  if (!STATE_CHANGING_METHODS.has(request.method.toUpperCase())) {
    return { ok: true };
  }

  const allowedOrigins = new Set<string>();
  const publicEnv = parsePublicEnv(env);
  allowedOrigins.add(new URL(publicEnv.NEXT_PUBLIC_APP_URL).origin);

  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto =
    request.headers.get("x-forwarded-proto") ??
    (request.url.startsWith("https://") ? "https" : "http");
  if (host) {
    allowedOrigins.add(`${proto}://${host}`);
  }

  const originHeader = request.headers.get("origin");
  if (originHeader) {
    try {
      const origin = new URL(originHeader).origin;
      if (allowedOrigins.has(origin)) {
        return { ok: true };
      }
      return { ok: false, reason: "Request origin is not permitted." };
    } catch {
      return { ok: false, reason: "Malformed Origin header." };
    }
  }

  const refererHeader = request.headers.get("referer");
  if (refererHeader) {
    try {
      const refererOrigin = new URL(refererHeader).origin;
      if (allowedOrigins.has(refererOrigin)) {
        return { ok: true };
      }
      return { ok: false, reason: "Request referer origin is not permitted." };
    } catch {
      return { ok: false, reason: "Malformed Referer header." };
    }
  }

  return {
    ok: false,
    reason: "Missing Origin or Referer header for state-changing request.",
  };
}
