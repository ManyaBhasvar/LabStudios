import type { DashboardStats } from "@/lib/dashboard/formatters";

interface StatMetricItem {
  label: string;
  value: number;
  hint: string;
}

export function DashboardStatsStrip({ stats }: { stats: DashboardStats }) {
  const metrics: StatMetricItem[] = [
    {
      label: "Total Agents",
      value: stats.totalAgents,
      hint: "Saved in your workspace",
    },
    {
      label: "Total Runs",
      value: stats.totalRuns,
      hint: "Executed via shared harness",
    },
    {
      label: "Completed Runs",
      value: stats.completedRuns,
      hint: "Passed completion checks",
    },
    {
      label: "Available Artifacts",
      value: stats.availableArtifacts,
      hint: "Ready deliverables stored",
    },
  ];

  return (
    <section aria-label="Workspace statistics">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
        {metrics.map((item) => (
          <div
            key={item.label}
            data-animate-item
            className="flex flex-col gap-1 bg-card px-4 py-3.5 sm:px-5 sm:py-4"
          >
            <dt className="text-xs font-medium text-muted-foreground">
              {item.label}
            </dt>
            <dd className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {item.value}
            </dd>
            <dd className="text-xs text-muted-foreground">{item.hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
