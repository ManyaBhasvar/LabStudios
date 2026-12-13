import Link from "next/link";
import {
  ArrowUpRight,
  FileSpreadsheet,
  FileText,
  Paperclip,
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
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  if (status === "verified") {
    return (
      <Badge
        variant="outline"
        className="h-6 gap-1.5 rounded-full border-border bg-secondary px-2 text-xs font-medium text-foreground"
      >
        <span className="size-1.5 shrink-0 rounded-full bg-status-verified" aria-hidden="true" />
        <span>Verified</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className="h-6 gap-1.5 rounded-full border-status-unverified/40 bg-secondary px-2 text-xs font-medium capitalize text-foreground"
    >
      <span className="size-1.5 shrink-0 rounded-full bg-status-unverified" aria-hidden="true" />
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
    <tr
      data-animate-item
      className="transition-colors duration-[var(--duration-state)] hover:bg-secondary/60"
    >
      <td className="px-3 py-2.5 align-middle">
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            href={`/workspace/${entry.agentId}?runId=${entry.id}`}
            prefetch={false}
            className="line-clamp-2 max-w-md text-[13px] font-medium text-foreground underline-offset-4 hover:text-primary-text hover:underline"
          >
            {entry.objectiveSummary}
          </Link>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground md:hidden">
            <span>{entry.agentName}</span>
            <span className="font-mono tabular-nums">Harness v{entry.harnessConfigVersion}</span>
          </div>
          <div className="hidden flex-wrap items-center gap-2 text-[11px] text-muted-foreground md:flex">
            <span className="inline-flex items-center gap-1">
              <OutputIcon className="size-3" aria-hidden="true" />
              <span>{formatOutputFormatLabel(entry.outputFormat)}</span>
            </span>
            <span className="font-mono tabular-nums">
              Harness v{entry.harnessConfigVersion}
            </span>
            {entry.agentDeleted ? (
              <Badge variant="outline" className="h-5 text-[11px] text-muted-foreground">
                Snapshot preserved
              </Badge>
            ) : null}
          </div>
        </div>
      </td>

      <td className="hidden px-3 py-2.5 align-middle text-[13px] text-muted-foreground md:table-cell">
        {entry.agentName}
      </td>

      <td className="px-3 py-2.5 align-middle whitespace-nowrap">
        <StatusBadge status={entry.status} />
      </td>

      <td className="hidden px-3 py-2.5 align-middle whitespace-nowrap lg:table-cell">
        <VerificationCompactBadge status={entry.verificationStatus} />
      </td>

      <td className="hidden px-3 py-2.5 text-right align-middle font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap sm:table-cell">
        {entry.totalSteps}
      </td>

      <td className="hidden px-3 py-2.5 text-right align-middle font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap xl:table-cell">
        {entry.durationMs !== null ? formatDurationMs(entry.durationMs) : "—"}
      </td>

      <td className="hidden px-3 py-2.5 text-right align-middle font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap md:table-cell">
        {formatRelativeOrShortDate(entry.updatedAt)}
      </td>

      <td className="hidden px-3 py-2.5 text-right align-middle text-xs text-muted-foreground whitespace-nowrap sm:table-cell">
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
          <span>None</span>
        )}
      </td>

      <td className="px-3 py-2.5 text-right align-middle whitespace-nowrap">
        <Link
          href={`/workspace/${entry.agentId}?runId=${entry.id}`}
          prefetch={false}
          className={buttonVariants({
            variant: isResumable ? "default" : "outline",
            size: "sm",
          })}
        >
          <span>Open Run</span>
          <ArrowUpRight data-icon="inline-end" strokeWidth={1.5} aria-hidden="true" />
        </Link>
      </td>
    </tr>
  );
}
