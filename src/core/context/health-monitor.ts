import type { ContextHealthSummaryMetadata } from "@/core/telemetry/harness-events";

export function calculateTokenReductionPercentage(
  estimatedTokensBefore: number,
  estimatedTokensAfter: number
): number {
  if (
    !Number.isFinite(estimatedTokensBefore) ||
    !Number.isFinite(estimatedTokensAfter) ||
    estimatedTokensBefore <= 0
  ) {
    return 0;
  }
  const delta = Math.max(0, estimatedTokensBefore - estimatedTokensAfter);
  return Math.round((delta / estimatedTokensBefore) * 1000) / 10;
}

export function buildContextHealthMetrics(params: {
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  actualInputTokens: number | null;
  removedDuplicateObservations: number;
  compactedObservationCount: number;
  retainedObservationCount: number;
  selectedEvidenceCount: number;
  previousCompactionCount: number;
  didCompact: boolean;
}): ContextHealthSummaryMetadata {
  const reductionPercentage = calculateTokenReductionPercentage(
    params.estimatedTokensBefore,
    params.estimatedTokensAfter
  );

  return {
    estimatedTokensBefore: params.estimatedTokensBefore,
    estimatedTokensAfter: params.estimatedTokensAfter,
    actualInputTokens: params.actualInputTokens,
    removedDuplicateObservations: params.removedDuplicateObservations,
    compactedObservationCount: params.compactedObservationCount,
    retainedObservationCount: params.retainedObservationCount,
    selectedEvidenceCount: params.selectedEvidenceCount,
    contextCompactionCount:
      params.previousCompactionCount + (params.didCompact ? 1 : 0),
    reductionPercentage,
  };
}
