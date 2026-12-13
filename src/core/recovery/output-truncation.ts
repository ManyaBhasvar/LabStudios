import { AIProviderError } from "@/providers/errors";

/**
 * Bounded recovery for provider output-token exhaustion.
 *
 * A truncated structured response is never repaired or executed. The only
 * permitted recovery is one smaller corrective synthesis request that is
 * validated against a compact schema, followed by deterministic deliverable
 * construction when enough committed evidence exists.
 */
export const MAX_TRUNCATION_RECOVERY_ATTEMPTS = 1;

/** Compact corrective synthesis must stay well below the normal decision budget. */
export const COMPACT_SYNTHESIS_MAX_OUTPUT_TOKENS = 900;

/** Excerpt characters copied from each committed evidence record. */
export const COMPACT_SYNTHESIS_EXCERPT_CHARS = 600;

/** Maximum committed evidence records included in a corrective request. */
export const COMPACT_SYNTHESIS_MAX_EVIDENCE = 6;

export function isOutputTruncationError(error: unknown): boolean {
  return error instanceof AIProviderError && error.code === "OUTPUT_TRUNCATED";
}

export function describeOutputTruncation(): string {
  return "Model output reached the provider output-token limit; the incomplete response was not executed.";
}

export interface TruncationRecoveryDecision {
  allowed: boolean;
  reason: string;
}

export function decideTruncationRecovery(params: {
  attemptsUsed: number;
  hasUsableEvidence: boolean;
  hasRemainingModelBudget: boolean;
  artifactGenerationAuthorized: boolean;
}): TruncationRecoveryDecision {
  if (params.attemptsUsed >= MAX_TRUNCATION_RECOVERY_ATTEMPTS) {
    return {
      allowed: false,
      reason: `Truncation recovery already attempted (${params.attemptsUsed}/${MAX_TRUNCATION_RECOVERY_ATTEMPTS}); no further retry loop.`,
    };
  }
  if (!params.artifactGenerationAuthorized) {
    return {
      allowed: false,
      reason: "Deliverable generation is not authorized for this agent definition.",
    };
  }
  if (!params.hasRemainingModelBudget) {
    return {
      allowed: false,
      reason: "No model-call capacity remains for a corrective synthesis request.",
    };
  }
  if (!params.hasUsableEvidence) {
    return {
      allowed: false,
      reason: "No committed usable research evidence exists for a corrective synthesis or fallback deliverable.",
    };
  }
  return {
    allowed: true,
    reason: "Requesting one compact corrective synthesis request within the existing budget.",
  };
}
