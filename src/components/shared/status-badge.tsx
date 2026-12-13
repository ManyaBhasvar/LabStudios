import { Badge } from "@/components/ui/badge";
import { getRunStatusMeta } from "@/lib/dashboard/formatters";
import { cn } from "@/lib/utils";
import type { RunStatus } from "@/types/run";

const DOT_TONES: Record<RunStatus, string> = {
  completed: "bg-status-verified",
  running: "bg-status-running",
  paused: "bg-status-unverified",
  awaiting_input: "bg-status-unverified",
  awaiting_approval: "bg-status-unverified",
  partially_completed: "bg-status-partial",
  failed: "bg-status-failed",
  stopped: "bg-status-stopped",
  pending: "bg-status-stopped",
};

const CHIP_TONES: Record<RunStatus, string> = {
  completed: "border-border bg-secondary text-foreground",
  running: "border-status-running/40 bg-secondary text-foreground",
  paused: "border-status-unverified/40 bg-secondary text-foreground",
  awaiting_input: "border-status-unverified/40 bg-secondary text-foreground",
  awaiting_approval: "border-status-unverified/45 bg-secondary text-foreground",
  partially_completed: "border-status-partial/45 bg-secondary text-foreground",
  failed: "border-status-failed/45 bg-secondary text-foreground",
  stopped: "border-border bg-secondary text-muted-foreground",
  pending: "border-border bg-secondary text-muted-foreground",
};

export function StatusBadge({
  status,
  className,
}: {
  status: RunStatus;
  className?: string;
}) {
  const meta = getRunStatusMeta(status);
  return (
    <Badge
      variant="outline"
      title={meta.description}
      className={cn(
        "h-6 gap-1.5 rounded-full px-2.5 text-xs font-medium",
        CHIP_TONES[status],
        className
      )}
    >
      <span
        className={cn("size-1.5 shrink-0 rounded-full", DOT_TONES[status])}
        aria-hidden="true"
      />
      <span>{meta.label}</span>
    </Badge>
  );
}
