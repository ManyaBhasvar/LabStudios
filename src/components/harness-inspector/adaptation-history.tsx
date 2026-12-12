"use client";

import { Badge } from "@/components/ui/badge";
import { formatRelativeOrShortDate } from "@/lib/dashboard/formatters";
import type { WorkspaceAdaptationEntry } from "@/lib/runs/schemas";

export function AdaptationHistoryPanel({
  history,
}: {
  history: readonly WorkspaceAdaptationEntry[];
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-foreground">Adaptation History</p>
        <Badge variant="outline" className="font-mono text-xs tabular-nums">
          {history.length} {history.length === 1 ? "transition" : "transitions"}
        </Badge>
      </div>

      {history.length === 0 ? (
        <p className="text-muted-foreground">
          No harness configuration changes recorded yet. Transitions appear when stage, active tools, skills, or context policies adapt.
        </p>
      ) : (
        <ol className="divide-y divide-border border-y border-border">
          {history.map((entry, idx) => (
            <li
              key={`${entry.previousVersion}-${entry.newVersion}-${idx}`}
              className="flex flex-col gap-1.5 py-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge
                  variant="outline"
                  className="border-primary/40 bg-primary/12 font-mono text-primary-text"
                >
                  v{entry.previousVersion} → v{entry.newVersion}
                </Badge>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {formatRelativeOrShortDate(entry.timestamp)}
                </span>
              </div>
              <p className="font-medium text-foreground">
                Trigger: <span className="font-mono">{entry.trigger}</span>
              </p>
              <p className="leading-relaxed text-muted-foreground">
                {entry.reason}
              </p>
              {entry.changedFields.length > 0 ? (
                <p className="font-mono text-muted-foreground">
                  Changed: {entry.changedFields.join(", ")}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
