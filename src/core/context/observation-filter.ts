import crypto from "node:crypto";
import type { BoundedObservation } from "@/core/harness/types";

export interface ObservationFilterResult {
  uniqueObservations: BoundedObservation[];
  removedDuplicateCount: number;
}

function normalizeForDedup(obs: BoundedObservation): string {
  const normalizedExcerpt = (obs.untrustedDataExcerpt ?? "")
    .trim()
    .slice(0, 600)
    .toLowerCase();
  const excerptHash = normalizedExcerpt
    ? crypto.createHash("sha256").update(normalizedExcerpt).digest("hex").slice(0, 16)
    : "none";

  // Artifact creations are uniquely keyed if artifactId differs; identical status/summary/excerpt from duplicate reads dedup.
  const keyObj = {
    actionName: obs.actionName,
    status: obs.status,
    summary: obs.summary.trim().toLowerCase(),
    artifactId: obs.artifactId ?? null,
    excerptHash,
  };
  return JSON.stringify(keyObj);
}

/**
 * Deduplicates equivalent repeated observations, keeping the most recent instance
 * while preserving distinct errors, distinct artifacts, and truncation flags.
 */
export function filterAndDeduplicateObservations(
  observations: readonly BoundedObservation[]
): ObservationFilterResult {
  const seenKeys = new Set<string>();
  const keptReversed: BoundedObservation[] = [];
  let removedDuplicateCount = 0;

  for (let i = observations.length - 1; i >= 0; i -= 1) {
    const obs = observations[i];
    const key = normalizeForDedup(obs);
    if (seenKeys.has(key)) {
      removedDuplicateCount += 1;
      continue;
    }
    seenKeys.add(key);
    keptReversed.push(obs);
  }

  return {
    uniqueObservations: keptReversed.reverse(),
    removedDuplicateCount,
  };
}
