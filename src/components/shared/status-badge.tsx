import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  MessageSquareWarning,
  PauseCircle,
  ShieldAlert,
  Square,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { getRunStatusMeta } from "@/lib/dashboard/formatters";
import { cn } from "@/lib/utils";
import type { RunStatus } from "@/types/run";

const TONE_CLASSES = {
  neutral: "border-border bg-muted/60 text-muted-foreground",
  info: "border-info/30 bg-info/12 text-info",
  warning: "border-warning/30 bg-warning/12 text-warning",
  success: "border-success/30 bg-success/12 text-success",
  destructive: "border-destructive/30 bg-destructive/15 text-destructive",
} as const;

function StatusIcon({ status }: { status: RunStatus }) {
  switch (status) {
    case "completed":
      return <CheckCircle2 aria-hidden="true" />;
    case "running":
      return <Activity aria-hidden="true" />;
    case "paused":
      return <PauseCircle aria-hidden="true" />;
    case "awaiting_input":
      return <MessageSquareWarning aria-hidden="true" />;
    case "awaiting_approval":
      return <ShieldAlert aria-hidden="true" />;
    case "partially_completed":
      return <AlertTriangle aria-hidden="true" />;
    case "stopped":
      return <Square aria-hidden="true" />;
    case "failed":
      return <XCircle aria-hidden="true" />;
    case "pending":
    default:
      return <Clock aria-hidden="true" />;
  }
}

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
      className={cn("font-medium", TONE_CLASSES[meta.tone], className)}
    >
      <StatusIcon status={status} />
      <span>{meta.label}</span>
    </Badge>
  );
}
