import crypto from "node:crypto";
import { z } from "zod";
import { SUPPORTED_AUTONOMOUS_TOOLS } from "@/core/harness/schemas";
import type { AgentDefinition } from "@/core/harness/types";

export const HARNESS_STRATEGIES = [
  "research_and_verify",
  "research_and_compare",
  "knowledge_synthesis",
  "direct_deliverable",
] as const;

export type HarnessStrategy = (typeof HARNESS_STRATEGIES)[number];

export const HARNESS_EXECUTION_STAGES = [
  "discover",
  "extract",
  "synthesize",
  "verify",
] as const;

export type HarnessExecutionStage = (typeof HARNESS_EXECUTION_STAGES)[number];

export const TRUSTED_SKILL_IDS = [
  "web_research",
  "eligibility_matching",
  "spreadsheet_generation",
] as const;

export type TrustedSkillId = (typeof TRUSTED_SKILL_IDS)[number];

export const contextPolicySchema = z
  .object({
    targetTokens: z.number().int().min(1500).max(32_000).default(8000),
    maxOutputTokensReserve: z.number().int().min(256).max(8192).default(2048),
    retainRecentObservations: z.number().int().min(1).max(8).default(5),
    compactionEnabled: z.boolean().default(true),
    protectOriginalObjective: z.literal(true).default(true),
  })
  .strict();

export const adaptationPolicySchema = z
  .object({
    loopDetectionEnabled: z.boolean().default(true),
    maxSameActionFailures: z.number().int().min(1).max(5).default(2),
    replanningEnabled: z.boolean().default(true),
    maxReplansPerRun: z.number().int().min(0).max(5).default(3),
  })
  .strict();

export const protectedInvariantsSchema = z
  .object({
    ownerId: z.string().uuid(),
    originalObjectiveHash: z.string().min(16).max(128),
    snapshotVersion: z.number().int().min(1),
    allowDestructiveActions: z.literal(false).default(false),
  })
  .strict();

export const runtimeHarnessConfigSchema = z
  .object({
    version: z.number().int().min(1),
    executionMode: z.literal("automatic").default("automatic"),
    strategy: z.enum(HARNESS_STRATEGIES),
    executionStage: z.enum(HARNESS_EXECUTION_STAGES),
    activeTools: z
      .array(z.enum(SUPPORTED_AUTONOMOUS_TOOLS))
      .max(SUPPORTED_AUTONOMOUS_TOOLS.length),
    activeSkills: z
      .array(z.enum(TRUSTED_SKILL_IDS))
      .max(TRUSTED_SKILL_IDS.length),
    contextPolicy: contextPolicySchema,
    verificationRequirements: z.array(z.string().trim().min(1).max(120)).max(12),
    adaptationPolicy: adaptationPolicySchema,
    protectedInvariants: protectedInvariantsSchema,
  })
  .strict();

export type RuntimeHarnessConfig = z.infer<typeof runtimeHarnessConfigSchema>;
export type ContextPolicy = z.infer<typeof contextPolicySchema>;
export type AdaptationPolicy = z.infer<typeof adaptationPolicySchema>;

export function hashObjective(userRequest: string): string {
  return crypto.createHash("sha256").update(userRequest.trim()).digest("hex");
}

export function isRuntimeHarnessConfig(raw: unknown): raw is RuntimeHarnessConfig {
  return runtimeHarnessConfigSchema.safeParse(raw).success;
}

export function parseRuntimeHarnessConfig(raw: unknown): RuntimeHarnessConfig | null {
  const parsed = runtimeHarnessConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function assertProtectedInvariants(params: {
  candidate: RuntimeHarnessConfig;
  definition: AgentDefinition;
  userRequest: string;
}): void {
  const { candidate, definition, userRequest } = params;
  const expectedObjHash = hashObjective(userRequest);

  if (candidate.protectedInvariants.ownerId !== definition.ownerId) {
    throw new Error("Harness invariant violation: ownerId cannot be changed.");
  }
  if (candidate.protectedInvariants.originalObjectiveHash !== expectedObjHash) {
    throw new Error("Harness invariant violation: original objective hash mismatch.");
  }
  if (candidate.protectedInvariants.allowDestructiveActions !== false) {
    throw new Error("Harness invariant violation: destructive actions cannot be auto-enabled.");
  }

  const allowedSet = new Set(definition.enabledTools);
  for (const toolId of candidate.activeTools) {
    if (!allowedSet.has(toolId)) {
      throw new Error(
        `Harness invariant violation: unauthorized tool "${toolId}" outside immutable agent snapshot.`
      );
    }
  }

  if (definition.enabledSkills.length > 0) {
    const allowedSkills = new Set(definition.enabledSkills);
    for (const skillId of candidate.activeSkills) {
      if (!allowedSkills.has(skillId)) {
        throw new Error(
          `Harness invariant violation: disabled skill "${skillId}" cannot be activated.`
        );
      }
    }
  }
}

export interface HarnessConfigDiff {
  changed: boolean;
  diffs: Record<string, { before: unknown; after: unknown }>;
}

export function computeHarnessConfigDiff(
  previous: RuntimeHarnessConfig,
  next: RuntimeHarnessConfig
): HarnessConfigDiff {
  const diffs: Record<string, { before: unknown; after: unknown }> = {};

  if (previous.strategy !== next.strategy) {
    diffs.strategy = { before: previous.strategy, after: next.strategy };
  }
  if (previous.executionStage !== next.executionStage) {
    diffs.executionStage = {
      before: previous.executionStage,
      after: next.executionStage,
    };
  }
  if (JSON.stringify(previous.activeTools) !== JSON.stringify(next.activeTools)) {
    diffs.activeTools = { before: previous.activeTools, after: next.activeTools };
  }
  if (JSON.stringify(previous.activeSkills) !== JSON.stringify(next.activeSkills)) {
    diffs.activeSkills = {
      before: previous.activeSkills,
      after: next.activeSkills,
    };
  }
  if (JSON.stringify(previous.contextPolicy) !== JSON.stringify(next.contextPolicy)) {
    diffs.contextPolicy = {
      before: previous.contextPolicy,
      after: next.contextPolicy,
    };
  }
  if (
    JSON.stringify(previous.verificationRequirements) !==
    JSON.stringify(next.verificationRequirements)
  ) {
    diffs.verificationRequirements = {
      before: previous.verificationRequirements,
      after: next.verificationRequirements,
    };
  }
  if (
    JSON.stringify(previous.adaptationPolicy) !==
    JSON.stringify(next.adaptationPolicy)
  ) {
    diffs.adaptationPolicy = {
      before: previous.adaptationPolicy,
      after: next.adaptationPolicy,
    };
  }

  return {
    changed: Object.keys(diffs).length > 0,
    diffs,
  };
}

export function finalizeConfigTransition(params: {
  previous: RuntimeHarnessConfig;
  candidateWithoutVersionBump: Omit<RuntimeHarnessConfig, "version">;
  definition: AgentDefinition;
  userRequest: string;
}): {
  nextConfig: RuntimeHarnessConfig;
  diff: HarnessConfigDiff;
} {
  const candidate: RuntimeHarnessConfig = runtimeHarnessConfigSchema.parse({
    ...params.candidateWithoutVersionBump,
    version: params.previous.version,
    protectedInvariants: params.previous.protectedInvariants,
  });

  assertProtectedInvariants({
    candidate,
    definition: params.definition,
    userRequest: params.userRequest,
  });

  const diff = computeHarnessConfigDiff(params.previous, candidate);
  const nextConfig: RuntimeHarnessConfig = diff.changed
    ? { ...candidate, version: params.previous.version + 1 }
    : params.previous;

  return { nextConfig, diff };
}
