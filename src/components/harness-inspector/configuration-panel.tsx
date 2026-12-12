"use client";

import { Badge } from "@/components/ui/badge";
import type { WorkspaceRuntimeConfigDto } from "@/lib/runs/schemas";

export function ConfigurationPanel({
  config,
}: {
  config: WorkspaceRuntimeConfigDto | null;
}) {
  if (!config) {
    return (
      <div className="flex flex-col gap-2 py-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">Runtime Configuration</p>
        <p>
          Harness configuration has not compiled yet. Start or advance a run to inspect active runtime directives.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">Runtime Configuration</p>
        <Badge
          variant="outline"
          className="border-primary/40 bg-primary/12 font-mono text-primary-text"
        >
          v{config.version}
        </Badge>
      </div>

      <dl className="divide-y divide-border border-y border-border">
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Strategy</dt>
          <dd className="font-mono text-foreground">{config.strategy}</dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Execution Stage</dt>
          <dd className="font-mono capitalize text-foreground">
            {config.executionStage}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Context Target</dt>
          <dd className="font-mono text-foreground tabular-nums">
            ~{config.contextPolicy.targetTokens.toLocaleString("en-US")} est. tokens
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Compaction Policy</dt>
          <dd className="text-foreground">
            {config.contextPolicy.compactionEnabled
              ? `Enabled (retain ${config.contextPolicy.retainRecentObservations})`
              : "Disabled"}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Loop / Replan Guard</dt>
          <dd className="text-foreground">
            Max {config.adaptationPolicy.maxSameActionFailures} fail /{" "}
            {config.adaptationPolicy.maxReplansPerRun} replans
          </dd>
        </div>
      </dl>

      {config.verificationRequirements.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground">
            Compiled Verification Gates
          </span>
          <div className="flex flex-wrap gap-1.5">
            {config.verificationRequirements.map((req) => (
              <Badge key={req} variant="secondary" className="font-mono text-xs">
                {req}
              </Badge>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
