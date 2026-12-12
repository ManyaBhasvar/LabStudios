import "server-only";
import { z } from "zod";
import { EnvironmentConfigurationError } from "@/lib/env/server";

const MODEL_ID_REGEX = /^[a-z0-9][a-z0-9._:/-]{1,127}$/i;

function normalizeOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export const geminiEnvSchema = z.object({
  GEMINI_API_KEY: z
    .string({
      error: "GEMINI_API_KEY is required.",
    })
    .trim()
    .min(1, "GEMINI_API_KEY is required."),
  GEMINI_MODEL_ID: z
    .string({
      error: "GEMINI_MODEL_ID is required.",
    })
    .trim()
    .regex(
      MODEL_ID_REGEX,
      "GEMINI_MODEL_ID must be a valid Gemini model identifier."
    ),
});

export interface GeminiConfig {
  apiKey: string;
  modelId: string;
}

export function parseGeminiConfig(
  env: Record<string, string | undefined> = process.env
): GeminiConfig {
  const result = geminiEnvSchema.safeParse({
    GEMINI_API_KEY: normalizeOptional(env.GEMINI_API_KEY),
    GEMINI_MODEL_ID: normalizeOptional(env.GEMINI_MODEL_ID),
  });

  if (!result.success) {
    const reasons = result.error.issues.map((issue) => issue.message).join(" ");
    throw new EnvironmentConfigurationError(
      `Gemini provider configuration is incomplete: ${reasons}`
    );
  }

  return {
    apiKey: result.data.GEMINI_API_KEY,
    modelId: result.data.GEMINI_MODEL_ID,
  };
}

export function isGeminiConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return geminiEnvSchema.safeParse({
    GEMINI_API_KEY: normalizeOptional(env.GEMINI_API_KEY),
    GEMINI_MODEL_ID: normalizeOptional(env.GEMINI_MODEL_ID),
  }).success;
}
