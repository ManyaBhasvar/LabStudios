import "server-only";
import { z } from "zod";

export class EnvironmentConfigurationError extends Error {
  readonly code = "ENV_CONFIGURATION_ERROR" as const;

  constructor(message: string) {
    super(message);
    this.name = "EnvironmentConfigurationError";
  }
}

function normalizeOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

const serverSupabaseEnvSchema = z
  .object({
    NEXT_PUBLIC_SUPABASE_URL: z
      .string({
        error: "NEXT_PUBLIC_SUPABASE_URL is required.",
      })
      .trim()
      .url("NEXT_PUBLIC_SUPABASE_URL must be a valid URL."),
    SUPABASE_SECRET_KEY: z.string().trim().min(1).optional(),
    // Documented legacy fallback supported when SUPABASE_SECRET_KEY is not set.
    SUPABASE_SERVICE_ROLE_KEY: z.string().trim().min(1).optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.SUPABASE_SECRET_KEY && !data.SUPABASE_SERVICE_ROLE_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_SECRET_KEY"],
        message:
          "SUPABASE_SECRET_KEY is required (or legacy SUPABASE_SERVICE_ROLE_KEY fallback).",
      });
    }
  });

const demoSessionEnvSchema = z.object({
  DEMO_SESSION_SECRET: z
    .string({
      error: "DEMO_SESSION_SECRET is required.",
    })
    .trim()
    .min(
      32,
      "DEMO_SESSION_SECRET must be at least 32 characters for secure HMAC signing."
    ),
});

export interface ServerSupabaseConfig {
  supabaseUrl: string;
  serverKey: string;
  keySource: "SUPABASE_SECRET_KEY" | "SUPABASE_SERVICE_ROLE_KEY";
}

export function parseServerSupabaseConfig(
  env: Record<string, string | undefined> = process.env
): ServerSupabaseConfig {
  const result = serverSupabaseEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: normalizeOptional(env.NEXT_PUBLIC_SUPABASE_URL),
    SUPABASE_SECRET_KEY: normalizeOptional(env.SUPABASE_SECRET_KEY),
    SUPABASE_SERVICE_ROLE_KEY: normalizeOptional(env.SUPABASE_SERVICE_ROLE_KEY),
  });

  if (!result.success) {
    const reasons = result.error.issues.map((issue) => issue.message).join(" ");
    throw new EnvironmentConfigurationError(
      `Database configuration is incomplete: ${reasons}`
    );
  }

  const secretKey = result.data.SUPABASE_SECRET_KEY;
  const legacyServiceRoleKey = result.data.SUPABASE_SERVICE_ROLE_KEY;

  if (secretKey) {
    return {
      supabaseUrl: result.data.NEXT_PUBLIC_SUPABASE_URL,
      serverKey: secretKey,
      keySource: "SUPABASE_SECRET_KEY",
    };
  }

  return {
    supabaseUrl: result.data.NEXT_PUBLIC_SUPABASE_URL,
    serverKey: legacyServiceRoleKey!,
    keySource: "SUPABASE_SERVICE_ROLE_KEY",
  };
}

export interface DemoSessionConfig {
  secret: string;
}

export function parseDemoSessionConfig(
  env: Record<string, string | undefined> = process.env
): DemoSessionConfig {
  const result = demoSessionEnvSchema.safeParse({
    DEMO_SESSION_SECRET: normalizeOptional(env.DEMO_SESSION_SECRET),
  });

  if (!result.success) {
    const reasons = result.error.issues.map((issue) => issue.message).join(" ");
    throw new EnvironmentConfigurationError(
      `Demo session configuration is incomplete: ${reasons}`
    );
  }

  return {
    secret: result.data.DEMO_SESSION_SECRET,
  };
}
