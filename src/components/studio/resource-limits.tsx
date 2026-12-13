"use client";

import { Gauge, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { StudioResourceLimitsSummary } from "@/lib/agents/configuration-schema";

export function ResourceLimits({
  limits,
}: {
  limits: StudioResourceLimitsSummary;
}) {
  const rows: readonly { label: string; value: string }[] = [
    { label: "Max reasoning steps", value: `${limits.maxSteps} steps` },
    { label: "Max AI model calls", value: `${limits.maxModelCalls} calls` },
    { label: "Max live web searches", value: `${limits.maxSearches} queries` },
    { label: "Max webpage extractions", value: `${limits.maxWebpageReads} pages` },
    {
      label: "Token ceiling per run",
      value: `${limits.maxTotalTokens.toLocaleString("en-US")} tokens`,
    },
    {
      label: "Per-tool timeout",
      value: `${(limits.maxToolExecutionMs / 1000).toFixed(0)} seconds`,
    },
    {
      label: "Physical model / tool attempt cap",
      value: `${limits.maxPhysicalModelAttempts} / ${limits.maxPhysicalToolAttempts}`,
    },
  ];

  return (
    <section
      id="section-resources"
      data-animate-item
      aria-labelledby="heading-resources"
      className="scroll-mt-24 flex flex-col gap-4 border-t border-border py-8"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="size-4 text-primary-text" aria-hidden="true" />
            <h2
              id="heading-resources"
              className="text-base font-semibold text-foreground"
            >
              Resources &amp; Execution Bounds
            </h2>
          </div>
          <Badge variant="outline" className="text-xs">
            <Lock className="size-3" aria-hidden="true" />
            <span>Hard Governor Caps</span>
          </Badge>
        </div>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          Platform execution limits enforced by the Resource Governor to prevent runaway loops or unbounded cost.
        </p>
      </div>
      <div>
        <dl className="grid gap-2.5 sm:grid-cols-2">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex flex-col gap-1 rounded-lg border border-border bg-card p-3.5"
            >
              <dt className="text-xs text-muted-foreground">{row.label}</dt>
              <dd className="font-mono text-sm font-medium tabular-nums text-foreground">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
