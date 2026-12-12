"use client";

import { Badge } from "@/components/ui/badge";
import type { WorkspaceContextHealthMetrics } from "@/lib/runs/schemas";

export function ContextHealthPanel({
  metrics,
}: {
  metrics: WorkspaceContextHealthMetrics;
}) {
  const hasOptimization = metrics.optimizationCount > 0;

  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">Adaptive Context Engine</p>
        <Badge variant="outline" className="font-mono text-xs tabular-nums">
          {metrics.optimizationCount}{" "}
          {metrics.optimizationCount === 1 ? "compaction" : "compactions"}
        </Badge>
      </div>

      {!hasOptimization && metrics.latestActualInputTokens === null ? (
        <p className="text-muted-foreground">
          No context compaction events recorded yet. Prompt context stays within configured target bounds.
        </p>
      ) : (
        <dl className="divide-y divide-border border-y border-border">
          <div className="flex items-center justify-between gap-2 py-2">
            <dt className="text-muted-foreground">Est. Tokens (Before / After)</dt>
            <dd className="font-mono text-foreground tabular-nums">
              {metrics.latestEstimatedBefore !== null &&
              metrics.latestEstimatedAfter !== null
                ? `~${metrics.latestEstimatedBefore.toLocaleString("en-US")} → ~${metrics.latestEstimatedAfter.toLocaleString("en-US")}`
                : "No compaction pair"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-2">
            <dt className="text-muted-foreground">Estimated Reduction</dt>
            <dd className="font-mono text-foreground tabular-nums">
              {metrics.latestReductionPercentage !== null
                ? `${metrics.latestReductionPercentage}%`
                : "Not compacted"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-2">
            <dt className="text-muted-foreground">Actual Provider Input Tokens</dt>
            <dd className="font-mono text-foreground tabular-nums">
              {metrics.latestActualInputTokens !== null
                ? metrics.latestActualInputTokens.toLocaleString("en-US")
                : "Unavailable"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-2">
            <dt className="text-muted-foreground">
              Compacted / Deduped / Retained
            </dt>
            <dd className="font-mono text-foreground tabular-nums">
              {metrics.compactedObservationCount} /{" "}
              {metrics.removedDuplicateObservations} /{" "}
              {metrics.retainedObservationCount}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 py-2">
            <dt className="text-muted-foreground">Selected Evidence Refs</dt>
            <dd className="font-mono text-foreground tabular-nums">
              {metrics.selectedEvidenceCount}
            </dd>
          </div>
        </dl>
      )}

      {metrics.budgetWarningsCount > 0 ? (
        <p className="text-xs text-warning">
          {metrics.budgetWarningsCount} context budget warning(s) emitted during compression.
        </p>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Estimated tokens use ~4 chars/token heuristic; actual input tokens come strictly from provider usage metadata.
      </p>
    </div>
  );
}
