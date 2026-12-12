"use client";

import { AlertTriangle, CheckCircle2, Square, XCircle } from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatDurationMs } from "@/lib/dashboard/formatters";
import { isRunTerminalStatus } from "@/lib/runs/client";
import type { WorkspaceRunDetail } from "@/lib/runs/schemas";

export function ResultSummary({ run }: { run: WorkspaceRunDetail }) {
  if (!isRunTerminalStatus(run.status)) {
    return null;
  }

  const durationMs =
    run.startedAt && run.completedAt
      ? Math.max(0, Date.parse(run.completedAt) - Date.parse(run.startedAt))
      : null;

  const lastTerminalEvent = [...run.events]
    .reverse()
    .find((e) =>
      [
        "run_completed",
        "run_partially_completed",
        "run_stopped",
        "run_failed",
      ].includes(e.eventType)
    );

  const v = run.verification;
  const unresolvedIssues = v
    ? v.issues.filter((i) => i.severity === "error" || i.severity === "warning")
    : [];

  return (
    <section
      aria-label="Execution outcome summary"
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {run.status === "completed" ? (
            <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
          ) : run.status === "partially_completed" ? (
            <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
          ) : run.status === "stopped" ? (
            <Square className="size-4 text-muted-foreground" aria-hidden="true" />
          ) : (
            <XCircle className="size-4 text-destructive" aria-hidden="true" />
          )}
          <h2 className="text-sm font-semibold text-foreground">
            Run Summary
          </h2>
          <StatusBadge status={run.status} />
        </div>
        {durationMs !== null ? (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            Duration: {formatDurationMs(durationMs)}
          </span>
        ) : null}
      </div>

      <p className="max-w-[65ch] text-sm leading-relaxed text-foreground">
        {lastTerminalEvent?.message ??
          run.errorSummary ??
          `Run finalized with status "${run.status}".`}
      </p>

      {run.errorSummary &&
      lastTerminalEvent?.message !== run.errorSummary ? (
        <p className="text-xs text-destructive">{run.errorSummary}</p>
      ) : null}

      {run.lastCompletionRejectionReason && run.status !== "completed" ? (
        <p className="text-xs text-muted-foreground">
          Unresolved verification note: {run.lastCompletionRejectionReason}
        </p>
      ) : null}

      {v ? (
        <div className="flex flex-wrap items-center gap-4 border-t border-border pt-3 text-xs text-muted-foreground tabular-nums">
          <span>
            Verification:{" "}
            <strong className="font-medium capitalize text-foreground">
              {v.status.replaceAll("_", " ")}
            </strong>
          </span>
          <span>
            Criteria passed: {v.counts.criteriaSatisfied}/
            {v.counts.requiredCriteriaEvaluated}
          </span>
          <span>Sources retrieved: {v.counts.sourcesRetrieved}</span>
          <span>Artifacts validated: {v.counts.artifactsValidated}</span>
        </div>
      ) : null}

      {unresolvedIssues.length > 0 ? (
        <ul className="flex flex-col gap-1 border-t border-border pt-2 text-xs text-warning">
          {unresolvedIssues.slice(0, 4).map((issue, i) => (
            <li key={`${issue.code}-${i}`}>• {issue.message}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
