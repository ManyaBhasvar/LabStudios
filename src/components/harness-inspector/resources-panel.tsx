"use client";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { formatDurationMs } from "@/lib/dashboard/formatters";
import type { WorkspaceResourceSummary } from "@/lib/runs/schemas";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function pct(used: number, max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / max) * 100)));
}

export function ResourcesPanel({
  resources,
}: {
  resources: WorkspaceResourceSummary;
}) {
  const { usage, limits, sessionActiveRuns, sessionMaxActiveRuns, quotaNotices } =
    resources;

  const meters: readonly { label: string; used: number; max: number }[] = [
    { label: "Execution Steps", used: usage.stepsExecuted, max: limits.maxSteps },
    { label: "Logical Model Calls", used: usage.modelCalls, max: limits.maxModelCalls },
    { label: "Web Searches", used: usage.searchesUsed, max: limits.maxSearches },
    { label: "Webpage Reads", used: usage.webpageReadsUsed, max: limits.maxWebpageReads },
    { label: "Total Tokens", used: usage.totalTokens, max: limits.maxTotalTokens },
  ];

  return (
    <div className="flex flex-col gap-4 py-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-foreground">Resource Governor</p>
        <span className="font-mono text-muted-foreground tabular-nums">
          Session active: {sessionActiveRuns} / {sessionMaxActiveRuns} runs
        </span>
      </div>

      {quotaNotices.length > 0 ? (
        <Alert className="border-warning/40 bg-warning/10">
          <AlertDescription className="text-xs text-warning">
            {quotaNotices[quotaNotices.length - 1]}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-3">
        {meters.map((m) => (
          <Progress key={m.label} value={pct(m.used, m.max)} max={100}>
            <ProgressLabel className="text-xs font-normal text-muted-foreground">
              {m.label}
            </ProgressLabel>
            <ProgressValue className="font-mono text-xs text-foreground">
              {() =>
                `${m.used.toLocaleString("en-US")} / ${m.max.toLocaleString("en-US")}`
              }
            </ProgressValue>
          </Progress>
        ))}
      </div>

      <dl className="divide-y divide-border border-y border-border">
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Physical Model Attempts</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {usage.modelAttempts} / {limits.maxPhysicalModelAttempts}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Logical / Physical Tool Calls</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {usage.logicalToolCalls} / {usage.toolAttempts} (cap{" "}
            {limits.maxPhysicalToolAttempts})
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Uncertain Interrupted Attempts</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {usage.uncertainModelAttempts} model / {usage.uncertainToolAttempts}{" "}
            tool
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Input / Output Tokens</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {usage.inputTokens.toLocaleString("en-US")} /{" "}
            {usage.outputTokens.toLocaleString("en-US")}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Cumulative Tool Duration</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {formatDurationMs(usage.cumulativeToolDurationMs)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Replans / Recoveries</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {usage.replansUsed} ({limits.maxReplans} cap) /{" "}
            {usage.recoveryOperationsUsed} ({limits.maxRecoveryOperations} cap)
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Generated Artifact Bytes</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {formatBytes(usage.totalArtifactBytes)} /{" "}
            {formatBytes(limits.maxTotalArtifactBytes)}
          </dd>
        </div>
      </dl>

      {usage.tokenMetadataUnavailableCount > 0 ? (
        <p className="text-xs text-muted-foreground">
          Provider omitted token counts on {usage.tokenMetadataUnavailableCount}{" "}
          response(s); unavailable counts are reported honestly rather than estimated as tokens.
        </p>
      ) : null}
    </div>
  );
}
