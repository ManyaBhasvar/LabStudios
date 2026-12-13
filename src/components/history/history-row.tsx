import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Paperclip,
  ShieldAlert,
} from "lucide-react";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { VerificationStatus } from "@/core/verification/schemas";
import {
  formatDurationMs,
  formatOutputFormatLabel,
  formatRelativeOrShortDate,
} from "@/lib/dashboard/formatters";
import type { RunHistoryEntryDto } from "@/lib/runs/history-read-model";

function VerificationCompactBadge({
  status,
}: {
  status: VerificationStatus | null;
}) {
  if (!status) {
    return null;
  }

  if (status === "verified") {
    return (
      <Badge
        variant="outline"
        className="border-info/40 bg-info/12 text-info gap-1 text-xs"
      >
        <CheckCircle2 className="size-3" aria-hidden="true" />
        <span>Verified</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className="border-warning/40 bg-warning/12 text-warning gap-1 text-xs capitalize"
    >
      <ShieldAlert className="size-3" aria-hidden="true" />
      <span>{status.replace(/_/g, " ")}</span>
    </Badge>
  );
}

export function HistoryRow({ entry }: { entry: RunHistoryEntryDto }) {
  const OutputIcon =
    entry.outputFormat === "spreadsheet" ? FileSpreadsheet : FileText;
  const isResumable =
    entry.status === "paused" ||
    entry.status === "awaiting_input" ||
    entry.status === "awaiting_approval";

  return (
    <div
      data-animate-item
      className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-muted/25 lg:flex-row lg:items-center lg:justify-between"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-foreground">
            {entry.agentName}
          </span>
          <StatusBadge status={entry.status} />
          <VerificationCompactBadge status={entry.verificationStatus} />
          <Badge variant="outline" className="font-mono text-xs">
            Harness v{entry.harnessConfigVersion}
          </Badge>
          {entry.agentDeleted ? (
            <Badge variant="outline" className="text-xs text-muted-foreground">
              Snapshot preserved
            </Badge>
          ) : null}
        </div>

        <p className="line-clamp-2 max-w-[75ch] text-xs leading-relaxed text-muted-foreground">
          {entry.objectiveSummary}
        </p>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <OutputIcon className="size-3.5" aria-hidden="true" />
            <span>{formatOutputFormatLabel(entry.outputFormat)}</span>
          </span>
          <span className="font-mono tabular-nums">
            {entry.totalSteps} {entry.totalSteps === 1 ? "step" : "steps"}
          </span>
          {entry.durationMs !== null ? (
            <span className="font-mono tabular-nums">
              {formatDurationMs(entry.durationMs)}
            </span>
          ) : null}
          <span className="font-mono tabular-nums">
            Created {formatRelativeOrShortDate(entry.createdAt)}
          </span>
          <span className="font-mono tabular-nums">
            Updated {formatRelativeOrShortDate(entry.updatedAt)}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2.5 lg:justify-end">
        {entry.availableArtifactCount > 0 ? (
          <Badge variant="secondary" className="gap-1 tabular-nums text-xs">
            <Paperclip aria-hidden="true" />
            <span>
              {entry.availableArtifactCount}{" "}
              {entry.availableArtifactCount === 1 ? "file" : "files"}
            </span>
          </Badge>
        ) : entry.deletedArtifactCount > 0 ? (
          <Badge variant="outline" className="text-xs text-muted-foreground">
            {entry.deletedArtifactCount} deleted
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">No files</span>
        )}

        <Link
          href={`/workspace/${entry.agentId}?runId=${entry.id}`}
          prefetch={false}
          className={buttonVariants({
            variant: isResumable ? "default" : "outline",
            size: "sm",
          })}
        >
          <span>Open Run</span>
          <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
