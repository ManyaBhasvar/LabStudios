import { z } from "zod";

export const APP_IDENTITY = {
  name: "Dynamic AI Agent Studio",
  tagline: "You define the agent. We make it reliable.",
  event: "Edvinci AI Hackathon 2026",
  problemStatement: "PS-04",
  summary:
    "A no-code platform for building and executing specialized AI agents on top of a shared dynamic harness with adaptive context, failure recovery, safety guards, and evidence-based verification.",
} as const;

export const publicAppConfigSchema = z.object({
  appUrl: z
    .string()
    .trim()
    .url("NEXT_PUBLIC_APP_URL must be a valid URL.")
    .default("http://localhost:3000"),
});

export type PublicAppConfig = z.infer<typeof publicAppConfigSchema>;

export function parsePublicAppConfig(
  env: Record<string, string | undefined> = process.env
): PublicAppConfig {
  const rawUrl = env.NEXT_PUBLIC_APP_URL?.trim();
  return publicAppConfigSchema.parse({
    appUrl: rawUrl && rawUrl.length > 0 ? rawUrl : undefined,
  });
}
