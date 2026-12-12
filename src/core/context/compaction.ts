import { selectRelevantExcerpt } from "@/core/context/relevance";
import type { BoundedObservation } from "@/core/harness/types";

export interface HistoricalActionSummary {
  stepSequence: number;
  actionName: string;
  status: BoundedObservation["status"];
  summary: string;
  truncated?: boolean;
}

export interface CompactionResult {
  retainedRecent: BoundedObservation[];
  historicalSummaries: HistoricalActionSummary[];
  failedApproaches: string[];
  compactedObservationCount: number;
}

/**
 * Deterministically compacts older or oversized observations without modifying
 * persistent DB evidence or protected system/objective layers.
 */
export function compactObservations(params: {
  observations: readonly BoundedObservation[];
  keywords: readonly string[];
  retainCount: number;
  maxExcerptChars: number;
  forceCompactExcerpts: boolean;
}): CompactionResult {
  const {
    observations,
    keywords,
    retainCount,
    maxExcerptChars,
    forceCompactExcerpts,
  } = params;

  const clampedRetain = Math.max(1, retainCount);
  const splitIndex = Math.max(0, observations.length - clampedRetain);
  const older = observations.slice(0, splitIndex);
  const recentRaw = observations.slice(splitIndex);

  let compactedObservationCount = 0;

  const historicalSummaries: HistoricalActionSummary[] = older.map((obs) => {
    compactedObservationCount += 1;
    return {
      stepSequence: obs.stepSequence,
      actionName: obs.actionName,
      status: obs.status,
      summary: obs.summary.slice(0, 220),
      truncated: obs.truncated,
    };
  });

  const retainedRecent: BoundedObservation[] = recentRaw.map((obs) => {
    if (!obs.untrustedDataExcerpt) {
      return obs;
    }
    const effectiveMax = forceCompactExcerpts
      ? Math.min(maxExcerptChars, 650)
      : maxExcerptChars;
    if (obs.untrustedDataExcerpt.length <= effectiveMax) {
      return obs;
    }
    const compacted = selectRelevantExcerpt({
      text: obs.untrustedDataExcerpt,
      keywords,
      maxChars: effectiveMax,
    });
    if (compacted.compacted) {
      compactedObservationCount += 1;
    }
    return {
      ...obs,
      untrustedDataExcerpt: compacted.excerpt,
      truncated: obs.truncated || compacted.compacted,
    };
  });

  const failedApproaches = Array.from(
    new Set(
      observations
        .filter((o) => o.status === "failed" || o.status === "approval_required")
        .map((o) => `step ${o.stepSequence} (${o.actionName}): ${o.summary.slice(0, 180)}`)
    )
  ).slice(-6);

  return {
    retainedRecent,
    historicalSummaries,
    failedApproaches,
    compactedObservationCount,
  };
}
