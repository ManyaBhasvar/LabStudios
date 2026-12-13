"use client";

import { FileSpreadsheet, FileText } from "lucide-react";
import {
  ArtifactAvailabilityBadge,
  ArtifactVerificationBadge,
} from "@/components/artifacts/artifact-availability";
import { ArtifactDownloadButton } from "@/components/artifacts/artifact-download-button";
import { formatRelativeOrShortDate } from "@/lib/dashboard/formatters";
import type {
  WorkspaceArtifactDto,
  WorkspaceVerificationSummary,
} from "@/lib/runs/schemas";
import { cn } from "@/lib/utils";

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ArtifactCard({
  artifact,
  verificationReport,
  onArtifactUnavailable,
}: {
  artifact: WorkspaceArtifactDto;
  verificationReport: WorkspaceVerificationSummary | null;
  onArtifactUnavailable?: () => void;
}) {
  const isSpreadsheet =
    artifact.fileFormat.toLowerCase().includes("xlsx") ||
    artifact.fileFormat.toLowerCase() === "spreadsheet" ||
    artifact.fileName.toLowerCase().endsWith(".xlsx");
  const Icon = isSpreadsheet ? FileSpreadsheet : FileText;

  const matchedVerif =
    verificationReport?.artifacts.find(
      (a) => a.artifactId === artifact.id || a.filename === artifact.fileName
    ) ?? null;

  return (
    <li className="flex flex-col gap-3 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            artifact.status === "deleted"
              ? "text-muted-foreground"
              : "text-primary-text"
          )}
          aria-hidden="true"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "truncate font-mono text-sm font-medium",
                artifact.status === "deleted"
                  ? "text-muted-foreground line-through"
                  : "text-foreground"
              )}
            >
              {artifact.fileName}
            </span>
            <ArtifactAvailabilityBadge status={artifact.status} />
            {artifact.status === "ready" ? (
              <ArtifactVerificationBadge verification={matchedVerif} />
            ) : null}
          </div>

          <span className="text-muted-foreground">
            {artifact.fileFormat.toUpperCase()} •{" "}
            {formatByteSize(artifact.fileSize)} •{" "}
            {formatRelativeOrShortDate(artifact.createdAt)}
          </span>

          {artifact.status === "deleted" ? (
            <span className="text-muted-foreground">
              Removed from private storage after explicit user approval; unavailable for download.
            </span>
          ) : null}
        </div>
      </div>

      {artifact.status === "ready" ? (
        <div className="shrink-0">
          <ArtifactDownloadButton
            artifactId={artifact.id}
            fileName={artifact.fileName}
            isSpreadsheet={isSpreadsheet}
            onDownloadUnavailable={onArtifactUnavailable}
          />
        </div>
      ) : null}
    </li>
  );
}
