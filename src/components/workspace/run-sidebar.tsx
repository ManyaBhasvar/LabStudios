"use client";

import { Plus } from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { formatRelativeOrShortDate } from "@/lib/dashboard/formatters";
import type { WorkspaceRunSummary } from "@/lib/runs/schemas";
import { cn } from "@/lib/utils";

export function RunSidebar({
  runs,
  selectedRunId,
  onSelectRun,
  onNewRun,
  isLoadingRun,
}: {
  runs: readonly WorkspaceRunSummary[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  onNewRun: () => void;
  isLoadingRun: boolean;
}) {
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-foreground">Workspace Runs</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onNewRun}
        >
          <Plus data-icon="inline-start" aria-hidden="true" />
          <span>New Run</span>
        </Button>
      </div>

      {runs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card/50 p-4 text-xs leading-relaxed text-muted-foreground">
          No executions recorded for this agent yet. Submit an objective in the task composer to begin.
        </div>
      ) : (
        <ScrollArea className="max-h-[540px] rounded-lg border border-border bg-card">
          <ul
            aria-label="Recent runs for this agent"
            className="divide-y divide-border"
          >
            {runs.map((run) => {
              const isSelected = run.id === selectedRunId;
              return (
                <li key={run.id}>
                  <button
                    type="button"
                    disabled={isLoadingRun}
                    onClick={() => onSelectRun(run.id)}
                    aria-current={isSelected ? "true" : undefined}
                    className={cn(
                      "flex w-full flex-col gap-2 border-l-2 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected
                        ? "border-l-indigo bg-accent text-accent-foreground"
                        : "border-l-transparent hover:bg-secondary/60"
                    )}
                  >
                    <p className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
                      {run.objective}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <StatusBadge status={run.status} />
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {formatRelativeOrShortDate(run.updatedAt)}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </ScrollArea>
      )}
    </div>
  );
}
