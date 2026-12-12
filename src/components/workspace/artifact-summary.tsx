"use client";

import { FileSpreadsheet, FileText, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatRelativeOrShortDate } from "@/lib/dashboard/formatters";
import type { WorkspaceArtifactDto } from "@/lib/runs/schemas";

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ArtifactSummary({
  artifacts,
}: {
  artifacts: readonly WorkspaceArtifactDto[];
}) {
  if (artifacts.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Generated artifacts"
      className="flex flex-col rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">
          Generated Deliverables
        </h2>
        <Badge variant="outline" className="text-xs text-muted-foreground">
          <Lock className="size-3" aria-hidden="true" />
          <span>Downloads enabled in Checkpoint 13</span>
        </Badge>
      </div>

      <ul className="divide-y divide-border">
        {artifacts.map((artifact) => {
          const isSpreadsheet =
            artifact.fileFormat.toLowerCase().includes("xlsx") ||
            artifact.fileName.toLowerCase().endsWith(".xlsx");
          const Icon = isSpreadsheet ? FileSpreadsheet : FileText;

          return (
            <li
              key={artifact.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Icon
                  className="size-4 shrink-0 text-primary-text"
                  aria-hidden="true"
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-mono text-sm font-medium text-foreground">
                    {artifact.fileName}
                  </span>
                  <span className="text-muted-foreground">
                    {artifact.fileFormat.toUpperCase()} •{" "}
                    {formatByteSize(artifact.fileSize)} •{" "}
                    {formatRelativeOrShortDate(artifact.createdAt)}
                  </span>
                </div>
              </div>
              <Badge
                variant="outline"
                className={
                  artifact.status === "ready"
                    ? "border-success/35 bg-success/12 text-success capitalize"
                    : "capitalize"
                }
              >
                {artifact.status}
              </Badge>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
