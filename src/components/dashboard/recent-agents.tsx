import Link from "next/link";
import { ArrowRight, FileSpreadsheet, FileText, Play, Workflow } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { SectionHeading } from "@/components/shared/page-heading";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  formatOutputFormatLabel,
  formatRelativeOrShortDate,
  type DashboardAgentSummary,
} from "@/lib/dashboard/formatters";

export function RecentAgents({
  agents,
}: {
  agents: readonly DashboardAgentSummary[];
}) {
  return (
    <section aria-label="Recent agents" className="flex flex-col gap-3">
      <SectionHeading
        title="Recent Agents"
        description="Specialized configurations scoped to your current demo workspace."
        actions={
          <Link
            href="/agents"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <span>View all</span>
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Link>
        }
      />

      {agents.length === 0 ? (
        <EmptyState
          icon={Workflow}
          title="No agents in your workspace yet."
          description="Create a custom agent in Agent Studio or launch from the Scholarship Discovery template."
          actionLabel="Create Agent"
          actionHref="/studio/new"
        />
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {agents.map((agent) => {
            const OutputIcon =
              agent.outputFormat === "spreadsheet" ? FileSpreadsheet : FileText;
            return (
              <div
                key={agent.id}
                data-animate-item
                className="flex flex-col gap-2 px-4 py-3 transition-colors duration-[var(--duration-state)] hover:bg-secondary/60 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/studio/${agent.id}`}
                      className="truncate text-sm font-medium text-foreground underline-offset-4 hover:text-primary-text hover:underline"
                    >
                      {agent.name}
                    </Link>
                    {agent.templateId ? (
                      <Badge variant="outline" className="font-mono text-xs">
                        {agent.templateId}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="line-clamp-1 text-xs text-muted-foreground">
                    {agent.description || "Custom agent definition."}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <OutputIcon className="size-3.5" aria-hidden="true" />
                    <span>{formatOutputFormatLabel(agent.outputFormat)}</span>
                  </span>
                  <span className="tabular-nums">
                    {agent.enabledToolsCount}{" "}
                    {agent.enabledToolsCount === 1 ? "tool" : "tools"}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatRelativeOrShortDate(agent.updatedAt)}
                  </span>
                  <Link
                    href={`/workspace/${agent.id}`}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    <Play data-icon="inline-start" aria-hidden="true" />
                    <span>Open Workspace</span>
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
