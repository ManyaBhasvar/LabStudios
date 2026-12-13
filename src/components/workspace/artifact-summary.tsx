"use client";

import { ArtifactCard } from "@/components/artifacts/artifact-card";
import { Badge } from "@/components/ui/badge";
import type {
  WorkspaceArtifactDto,
  WorkspaceVerificationSummary,
} from "@/lib/runs/schemas";

export function ArtifactSummary({
  artifacts,
  verification = null,
  onArtifactUnavailable,
}: {
  artifacts: readonly WorkspaceArtifactDto[];
  verification?: WorkspaceVerificationSummary | null;
  onArtifactUnavailable?: () => void;
}) {
  if (artifacts.length === 0) {
    return null;
  }

  const readyCount = artifacts.filter((a) => a.status === "ready").length;

  return (
    <section
      aria-label="Generated artifacts"
      className="flex flex-col rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Generated Deliverables
          </h2>
          <Badge variant="outline" className="font-mono text-xs tabular-nums">
            {readyCount} available / {artifacts.length} total
          </Badge>
        </div>
        <span className="text-xs text-muted-foreground">
          Private session-scoped downloads
        </span>
      </div>

      <ul className="divide-y divide-border">
        {artifacts.map((artifact) => (
          <ArtifactCard
            key={artifact.id}
            artifact={artifact}
            verificationReport={verification}
            onArtifactUnavailable={onArtifactUnavailable}
          />
        ))}
      </ul>
    </section>
  );
}
