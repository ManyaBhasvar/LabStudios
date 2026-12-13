"use client";

import { useState } from "react";
import { Check, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

function parseDownloadFilename(
  contentDisposition: string | null,
  fallback: string
): string {
  if (!contentDisposition) return fallback;
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // fall through
    }
  }
  const quotedMatch = contentDisposition.match(/filename="([^"]+)"/i);
  if (quotedMatch && quotedMatch[1]) {
    return quotedMatch[1];
  }
  return fallback;
}

export function ArtifactDownloadButton({
  artifactId,
  fileName,
  isSpreadsheet,
  onDownloadUnavailable,
}: {
  artifactId: string;
  fileName: string;
  isSpreadsheet: boolean;
  onDownloadUnavailable?: () => void;
}) {
  const [downloadState, setDownloadState] = useState<
    "idle" | "downloading" | "started" | "error"
  >("idle");
  const [feedback, setFeedback] = useState<string | null>(null);

  async function handleDownload() {
    if (downloadState === "downloading") return;
    setDownloadState("downloading");
    setFeedback(null);

    try {
      const response = await fetch(
        `/api/artifacts/${encodeURIComponent(artifactId)}/download`,
        {
          method: "GET",
          credentials: "same-origin",
        }
      );

      if (!response.ok) {
        const errPayload = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        if (response.status === 410 || response.status === 404 || response.status === 409) {
          onDownloadUnavailable?.();
        }
        throw new Error(
          errPayload?.error ??
            `Unable to download artifact (HTTP ${response.status}).`
        );
      }

      const blob = await response.blob();
      const targetName = parseDownloadFilename(
        response.headers.get("content-disposition"),
        fileName
      );

      const objectUrl = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = targetName;
        anchor.rel = "noopener";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }

      setDownloadState("started");
      setFeedback(`Download initiated: ${targetName}`);
    } catch (err) {
      setDownloadState("error");
      setFeedback(
        err instanceof Error ? err.message : "Failed to download artifact."
      );
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={downloadState === "downloading"}
        onClick={() => void handleDownload()}
      >
        {downloadState === "downloading" ? (
          <Loader2
            className="animate-spin"
            data-icon="inline-start"
            aria-hidden="true"
          />
        ) : downloadState === "started" ? (
          <Check data-icon="inline-start" aria-hidden="true" />
        ) : (
          <Download data-icon="inline-start" aria-hidden="true" />
        )}
        <span>
          {downloadState === "downloading"
            ? "Downloading..."
            : isSpreadsheet
              ? "Download Excel"
              : "Download Markdown"}
        </span>
      </Button>

      {feedback ? (
        <span
          role={downloadState === "error" ? "alert" : "status"}
          aria-live="polite"
          className={
            downloadState === "error"
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {feedback}
        </span>
      ) : null}
    </div>
  );
}
