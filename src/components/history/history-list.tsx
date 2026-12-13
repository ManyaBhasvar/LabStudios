"use client";

import { History, Loader2 } from "lucide-react";
import { HistoryRow } from "@/components/history/history-row";
import { EmptyState } from "@/components/shared/empty-state";
import { MotionStaggerGroup } from "@/components/shared/motion-scope";
import { Button } from "@/components/ui/button";
import type { RunHistoryEntryDto } from "@/lib/runs/history-read-model";

export function HistoryList({
  items,
  totalMatchingRuns,
  totalOwnerRuns,
  hasMore,
  isLoading,
  hasActiveFilters,
  onLoadMore,
  onResetFilters,
}: {
  items: readonly RunHistoryEntryDto[];
  totalMatchingRuns: number;
  totalOwnerRuns: number;
  hasMore: boolean;
  isLoading: boolean;
  hasActiveFilters: boolean;
  onLoadMore: () => void;
  onResetFilters: () => void;
}) {
  if (totalOwnerRuns === 0) {
    return (
      <EmptyState
        icon={History}
        title="No agent runs recorded yet."
        description="Execute a task in Agent Workspace to build an auditable timeline of runs, harness adaptations, verification reports, and downloadable deliverables."
        actionLabel="Go to My Agents"
        actionHref="/agents"
      />
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-card/50 px-6 py-10 text-center">
        <History className="size-5 text-muted-foreground" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-foreground">
            No matching runs found
          </h2>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            Try clearing your search terms or switching agent/status filters to view other recorded executions in this workspace.
          </p>
        </div>
        {hasActiveFilters ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResetFilters}
          >
            Reset Filters
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">
          Showing {items.length} of {totalMatchingRuns} matching{" "}
          {totalMatchingRuns === 1 ? "run" : "runs"}
        </span>
        {hasActiveFilters ? (
          <span className="font-mono tabular-nums">
            Total in workspace: {totalOwnerRuns}
          </span>
        ) : null}
      </div>

      <MotionStaggerGroup className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {items.map((entry) => (
          <HistoryRow key={entry.id} entry={entry} />
        ))}
      </MotionStaggerGroup>

      {hasMore ? (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={onLoadMore}
          >
            {isLoading ? (
              <>
                <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
                <span>Loading older runs...</span>
              </>
            ) : (
              <span>Load More Runs</span>
            )}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
