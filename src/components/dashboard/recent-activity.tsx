import Link from "next/link";
import { Activity, ArrowRight, ArrowUpRight, Paperclip } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { SectionHeading } from "@/components/shared/page-heading";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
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
        actions={
          <Link
            href="/history"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <span>View History</span>
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Link>
        }
      />

      {activity.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No executions yet."
          description="Completed and interrupted tasks will appear here as your agents perform work."
        />
      ) : (
        <div className="w-full overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-border bg-secondary">
                <th
                  scope="col"
                  className="px-3 py-2 text-xs font-medium text-muted-foreground"
                >
                  Objective
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 text-xs font-medium text-muted-foreground md:table-cell"
                >
                  Agent
                </th>
                <th
                  scope="col"
                  className="px-3 py-2 text-xs font-medium text-muted-foreground"
                >
                  Status
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 text-right text-xs font-medium text-muted-foreground sm:table-cell"
                >
                  Artifacts
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 text-right text-xs font-medium text-muted-foreground lg:table-cell"
                >
                  Duration
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-2 text-right text-xs font-medium text-muted-foreground sm:table-cell"
                >
                  Started
                </th>
                <th
                  scope="col"
                  className="px-3 py-2 text-right text-xs font-medium text-muted-foreground"
                >
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {activity.map((run) => (
                <tr
                  key={run.id}
                  data-animate-item
                  className="transition-colors duration-[var(--duration-state)] hover:bg-secondary/60"
                >
                  <td className="px-3 py-2.5 align-middle">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <Link
                        href={`/workspace/${run.agentId}?runId=${run.id}`}
                        prefetch={false}
                        className="line-clamp-1 max-w-md text-[13px] font-medium text-foreground underline-offset-4 hover:text-primary-text hover:underline"
                      >
                        {run.requestSummary}
                      </Link>
                      <span className="text-xs text-muted-foreground md:hidden">
                        {run.agentName}
                      </span>
                    </div>
                  </td>
                  <td className="hidden px-3 py-2.5 align-middle text-[13px] text-muted-foreground md:table-cell">
                    {run.agentName}
                  </td>
                  <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="hidden px-3 py-2.5 text-right align-middle text-xs text-muted-foreground tabular-nums whitespace-nowrap sm:table-cell">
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
                      <span>None</span>
                    )}
                  </td>
                  <td className="hidden px-3 py-2.5 text-right align-middle font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap lg:table-cell">
                    {run.durationMs !== null
                      ? formatDurationMs(run.durationMs)
                      : "—"}
                  </td>
                  <td className="hidden px-3 py-2.5 text-right align-middle font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap sm:table-cell">
                    {formatRelativeOrShortDate(run.createdAt)}
                  </td>
                  <td className="px-3 py-2.5 text-right align-middle whitespace-nowrap">
                    <Link
                      href={`/workspace/${run.agentId}?runId=${run.id}`}
                      prefetch={false}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <span>Open Run</span>
                      <ArrowUpRight data-icon="inline-end" strokeWidth={1.5} aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
