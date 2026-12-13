"use client";

import { Badge } from "@/components/ui/badge";
import type { WorkspaceEventDto } from "@/lib/runs/schemas";
import { cn } from "@/lib/utils";

const CATEGORY_TONES: Record<WorkspaceEventDto["category"], string> = {
  lifecycle: "border-border bg-muted/60 text-muted-foreground",
  planning: "border-info/30 bg-info/12 text-info",
  model: "border-border bg-muted/60 text-foreground",
  tool: "border-primary/40 bg-primary/12 text-primary-text",
  harness: "border-primary/40 bg-primary/12 text-primary-text",
  context: "border-info/30 bg-info/12 text-info",
  intelligence: "border-warning/35 bg-warning/12 text-warning",
  recovery: "border-warning/35 bg-warning/12 text-warning",
  resource: "border-border bg-muted/60 text-muted-foreground",
  verification: "border-success/35 bg-success/12 text-success",
  safety: "border-destructive/35 bg-destructive/15 text-destructive",
  approval: "border-warning/35 bg-warning/12 text-warning",
};

function formatTimeUtcShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString("en-US", {
    timeZone: "UTC",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function TimelineEventRow({
  event,
}: {
  event: WorkspaceEventDto;
}) {
  const hasMetadata = Object.keys(event.metadata).length > 0;

  return (
    <li
      data-seq={event.sequence}
      className="flex flex-col gap-2 px-4 py-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-muted-foreground tabular-nums">
            #{String(event.sequence).padStart(2, "0")}
          </span>
          <Badge
            variant="outline"
            className={cn("capitalize", CATEGORY_TONES[event.category])}
          >
            {event.category}
          </Badge>
          <span className="font-mono text-muted-foreground">
            {event.eventType}
          </span>
        </div>
        <time
          dateTime={event.createdAt}
          className="font-mono text-muted-foreground tabular-nums"
        >
          {formatTimeUtcShort(event.createdAt)}
        </time>
      </div>

      <p className="leading-relaxed text-foreground">{event.message}</p>

      {hasMetadata ? (
        <details className="group">
          <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
            Technical details
          </summary>
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted/40 p-2.5 font-mono text-xs text-muted-foreground">
            {JSON.stringify(event.metadata, null, 2)}
          </pre>
        </details>
      ) : null}
    </li>
  );
}
