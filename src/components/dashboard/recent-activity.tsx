import { Activity, Paperclip } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { SectionHeading } from "@/components/shared/page-heading";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import {
  formatDurationMs,
  formatRelativeOrShortDate,
  type DashboardActivitySummary,
} from "@/lib/dashboard/formatters";

export function RecentActivity({
  activity,
}: {
  activity: readonly DashboardActivitySummary[];
}) {
  return (
    <section aria-label="Recent execution activity" className="flex flex-col gap-3">
      <SectionHeading
        title="Recent Execution Activity"
        description="Read-only record of verified tasks, checkpoints, and deliverables in this workspace."
      />

      {activity.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No executions yet."
          description="Completed and interrupted tasks will appear here as your agents perform work."
        />
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {activity.map((run) => (
            <div
              key={run.id}
              data-animate-item
              className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {run.agentName}
                  </span>
                  <StatusBadge status={run.status} />
                </div>
                <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {run.requestSummary}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs text-muted-foreground sm:flex-col sm:items-end sm:gap-1">
                <span className="font-mono tabular-nums">
                  {formatRelativeOrShortDate(run.createdAt)}
                </span>
                <div className="flex items-center gap-2">
                  {run.durationMs !== null ? (
                    <span className="font-mono tabular-nums">
                      {formatDurationMs(run.durationMs)}
                    </span>
                  ) : null}
                  {run.availableArtifactCount > 0 ? (
                    <Badge variant="secondary" className="gap-1 tabular-nums">
                      <Paperclip aria-hidden="true" />
                      <span>
                        {run.availableArtifactCount}{" "}
                        {run.availableArtifactCount === 1
                          ? "artifact"
                          : "artifacts"}
                      </span>
                    </Badge>
                  ) : (
                    <span>No files</span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
