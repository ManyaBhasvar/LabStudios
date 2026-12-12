import "server-only";
import { z } from "zod";
import { EnvironmentConfigurationError } from "@/lib/env/server";

function normalizeOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export const tavilyEnvSchema = z.object({
  TAVILY_API_KEY: z
    .string({
      error: "TAVILY_API_KEY is required.",
    })
    .trim()
    .min(1, "TAVILY_API_KEY is required."),
});

export interface TavilyConfig {
  apiKey: string;
}

export function parseTavilyConfig(
  env: Record<string, string | undefined> = process.env
): TavilyConfig {
  const result = tavilyEnvSchema.safeParse({
    TAVILY_API_KEY: normalizeOptional(env.TAVILY_API_KEY),
  });

  if (!result.success) {
    const reasons = result.error.issues.map((issue) => issue.message).join(" ");
    throw new EnvironmentConfigurationError(
      `Research provider configuration is incomplete: ${reasons}`
    );
  }

  return {
    apiKey: result.data.TAVILY_API_KEY,
  };
}

export function isTavilyConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return tavilyEnvSchema.safeParse({
    TAVILY_API_KEY: normalizeOptional(env.TAVILY_API_KEY),
  }).success;
}
