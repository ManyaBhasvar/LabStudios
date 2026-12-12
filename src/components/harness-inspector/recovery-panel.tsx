"use client";

import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatRelativeOrShortDate } from "@/lib/dashboard/formatters";
import type { WorkspaceRecoverySummary } from "@/lib/runs/schemas";

export function RecoveryPanel({
  recovery,
}: {
  recovery: WorkspaceRecoverySummary;
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">
          Checkpoints &amp; Recovery
        </p>
        <Badge variant="outline" className="font-mono tabular-nums">
          Checkpoint #{recovery.latestCheckpointSequence}
        </Badge>
      </div>

      <dl className="divide-y divide-border border-y border-border">
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Completed Step Index</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {recovery.completedStepIndex}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Latest Checkpoint Time</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {recovery.latestCheckpointAt
              ? formatRelativeOrShortDate(recovery.latestCheckpointAt)
              : "Pending"}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Recovery Operations</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {recovery.recoveryOperationsUsed}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">
            Interrupted Ops / Expired Leases
          </dt>
          <dd className="font-mono text-foreground tabular-nums">
            {recovery.interruptedOperationsDetected} /{" "}
            {recovery.expiredLeasesRecovered}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Outcome-Unknown Reconciled</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {recovery.outcomeUnknownCount}
          </dd>
        </div>
      </dl>

      {!recovery.recoveryRequired ? (
        <div className="flex items-center gap-2 text-muted-foreground">
          <ShieldCheck
            className="size-3.5 shrink-0 text-success"
            aria-hidden="true"
          />
          <span>No recovery required during this run.</span>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 text-muted-foreground">
          {recovery.lastRecoveryMessage ? (
            <p className="text-foreground">{recovery.lastRecoveryMessage}</p>
          ) : null}
          {recovery.reusedArtifacts.length > 0 ? (
            <p>
              Reused existing artifact(s):{" "}
              <span className="font-mono text-foreground">
                {recovery.reusedArtifacts.map((a) => a.filename).join(", ")}
              </span>
            </p>
          ) : null}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Checkpoints survive serverless stops and browser closure for explicit resumption; runs do not advance automatically while disconnected.
      </p>
    </div>
  );
}
