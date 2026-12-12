import { z } from "zod";

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z
    .string()
    .trim()
    .url("NEXT_PUBLIC_APP_URL must be a valid URL.")
    .default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .trim()
    .url("NEXT_PUBLIC_SUPABASE_URL must be a valid URL.")
    .optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().trim().min(1).optional(),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

function normalizeOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function parsePublicEnv(
  env: Record<string, string | undefined> = process.env
): PublicEnv {
  return publicEnvSchema.parse({
    NEXT_PUBLIC_APP_URL: normalizeOptional(env.NEXT_PUBLIC_APP_URL),
    NEXT_PUBLIC_SUPABASE_URL: normalizeOptional(env.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: normalizeOptional(
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    ),
  });
}

export function getRequiredPublicSupabaseEnv(
  env: Record<string, string | undefined> = process.env
): {
  supabaseUrl: string;
  publishableKey: string;
} {
  const parsed = parsePublicEnv(env);
  if (!parsed.NEXT_PUBLIC_SUPABASE_URL) {
    throw new Error(
      "Missing required environment variable: NEXT_PUBLIC_SUPABASE_URL."
    );
  }
  if (!parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    throw new Error(
      "Missing required environment variable: NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
    );
  }
  return {
    supabaseUrl: parsed.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
}
