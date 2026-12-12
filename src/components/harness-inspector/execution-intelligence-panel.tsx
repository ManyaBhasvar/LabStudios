"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { WorkspaceIntelligenceSummary } from "@/lib/runs/schemas";

export function ExecutionIntelligencePanel({
  intelligence,
}: {
  intelligence: WorkspaceIntelligenceSummary;
}) {
  const hasEvents =
    intelligence.blockedActionsCount > 0 ||
    intelligence.loopDetectionCount > 0 ||
    intelligence.replanCount > 0 ||
    intelligence.intelligenceMessages.length > 0;

  return (
    <div className="flex flex-col gap-3 py-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-foreground">Execution Intelligence</p>
        <div className="flex items-center gap-1.5">
          <Badge variant="outline" className="font-mono tabular-nums">
            Loops: {intelligence.loopDetectionCount}
          </Badge>
          <Badge variant="outline" className="font-mono tabular-nums">
            Replans: {intelligence.replanCount}
          </Badge>
        </div>
      </div>

      {!hasEvents ? (
        <div className="flex items-center gap-2 text-muted-foreground">
          <CheckCircle2
            className="size-3.5 shrink-0 text-success"
            aria-hidden="true"
          />
          <span>No execution loops or blocked action stalls detected.</span>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {intelligence.blockedActions.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="font-medium text-warning">
                Blocked Action Fingerprints ({intelligence.blockedActionsCount})
              </span>
              <ul className="divide-y divide-border border-y border-border">
                {intelligence.blockedActions.map((blocked, idx) => (
                  <li
                    key={`${blocked.actionName}-${idx}`}
                    className="flex flex-col gap-1 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-foreground">
                        <AlertTriangle
                          className="size-3.5 text-warning"
                          aria-hidden="true"
                        />
                        {blocked.actionName}
                      </span>
                      <Badge variant="secondary" className="font-mono">
                        {blocked.failureCount} fails
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">{blocked.reason}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {intelligence.pendingReplan ? (
            <div className="rounded-md bg-warning/10 p-2.5 text-foreground">
              <p className="font-medium">
                Pending Replan ({intelligence.pendingReplan.trigger})
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {intelligence.pendingReplan.reason}
              </p>
            </div>
          ) : null}

          {intelligence.intelligenceMessages.length > 0 ? (
            <ul className="flex flex-col gap-1.5 text-muted-foreground">
              {intelligence.intelligenceMessages.slice(-4).map((msg, i) => (
                <li key={`${msg.eventType}-${i}`}>
                  <span className="font-mono text-foreground">
                    [{msg.eventType}]
                  </span>{" "}
                  {msg.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}
