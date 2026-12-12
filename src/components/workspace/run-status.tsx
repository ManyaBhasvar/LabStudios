"use client";

import { useEffect, useRef } from "react";
import { animate, createScope } from "animejs";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatDurationMs } from "@/lib/dashboard/formatters";
import type { WorkspaceRunDetail } from "@/lib/runs/schemas";
import type { RunStatus } from "@/types/run";

function describeRunState(
  status: RunStatus,
  options: {
    isAdvancing: boolean;
    isPossiblyInterrupted: boolean;
    quotaNotices: readonly string[];
    cancellationRequested: boolean;
  }
): string {
  if (options.isPossiblyInterrupted && !options.isAdvancing) {
    return "Previous browser session ended or lease expired while active. Committed checkpoints remain intact — click Resume Execution to recover and continue.";
  }
  switch (status) {
    case "pending":
      return "Run created with immutable agent snapshot. Ready to begin planning.";
    case "running":
      if (options.cancellationRequested) {
        return "Stop or pause requested — waiting for active operation to commit safely.";
      }
      return options.isAdvancing
        ? "Executing next bounded Dynamic Harness step via AI Gateway & Tool Gateway."
        : "Run active; committed progress is persisted after every bounded step.";
    case "paused":
      return options.quotaNotices.length > 0
        ? options.quotaNotices[options.quotaNotices.length - 1]
        : "Execution paused. All checkpoints, evidence, and usage counters are preserved.";
    case "awaiting_input":
      return "Agent requested user clarification before taking its next action.";
    case "awaiting_approval":
      return "Protected action requires explicit human authorization (Checkpoint 13). Auto-advancement is safely halted without bypassing approvals.";
    case "completed":
      return "Execution satisfied verification gates and finished cleanly.";
    case "partially_completed":
      return "Execution saved verified partial results before reaching budget caps or unresolved verification criteria.";
    case "stopped":
      return "Execution was stopped by user request. Committed work and artifacts remain preserved; start a new run for fresh tasks.";
    case "failed":
      return "Execution terminated due to an unrecoverable error or exhausted recovery limits.";
  }
}

export function RunStatusCard({
  run,
  isAdvancing,
}: {
  run: WorkspaceRunDetail;
  isAdvancing: boolean;
}) {
  const pulseRef = useRef<HTMLDivElement | null>(null);
  const durationMs =
    run.startedAt && run.completedAt
      ? Math.max(0, Date.parse(run.completedAt) - Date.parse(run.startedAt))
      : null;

  useEffect(() => {
    const node = pulseRef.current;
    if (!node) return;
    const scope = createScope({
      root: node,
      mediaQueries: {
        reducedMotion: "(prefers-reduced-motion: reduce)",
      },
    }).add((self) => {
      if (self?.matches.reducedMotion) return;
      animate(node, {
        opacity: [0.75, 1],
        duration: 180,
        ease: "out(2)",
      });
    });
    return () => scope.revert();
  }, [run.status]);

  const explanation = describeRunState(run.status, {
    isAdvancing,
    isPossiblyInterrupted: run.isPossiblyInterrupted,
    quotaNotices: run.resources.quotaNotices,
    cancellationRequested: run.cancellationRequested,
  });

  return (
    <div
      ref={pulseRef}
      role="status"
      aria-atomic="true"
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={run.status} />
          <Badge variant="outline" className="font-mono text-xs capitalize">
            Stage: {run.currentStage}
          </Badge>
          {run.runtimeHarnessConfig ? (
            <Badge
              variant="outline"
              className="border-primary/40 bg-primary/10 font-mono text-xs text-primary-text"
            >
              Harness v{run.runtimeHarnessConfig.version}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums">
          <span>{run.resources.usage.stepsExecuted} steps</span>
          {durationMs !== null ? (
            <span>{formatDurationMs(durationMs)}</span>
          ) : null}
        </div>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        {explanation}
      </p>
    </div>
  );
}
