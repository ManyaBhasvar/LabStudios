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
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {metrics.map((item) => (
          <div
            key={item.label}
            data-animate-item
            title={item.hint}
            className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-4 py-3"
          >
            <div className="flex items-center justify-between gap-2">
              <dt className="text-xs font-medium text-muted-foreground">
                {item.label}
              </dt>
              <dd className="text-[15px] font-semibold text-foreground tabular-nums">
                {item.value}
              </dd>
            </div>
            <dd className="text-xs text-muted-foreground">{item.hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
