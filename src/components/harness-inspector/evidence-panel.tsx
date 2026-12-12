"use client";

import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { WorkspaceEvidenceDto } from "@/lib/runs/schemas";
import { cn } from "@/lib/utils";

function isSafeHttpUrl(raw: string | null): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

const CATEGORY_LABELS: Record<WorkspaceEvidenceDto["category"], string> = {
  discovery_snippet: "Search Snippet",
  retrieved_source: "Retrieved Source",
  verified_excerpt: "Verified Excerpt",
  structured_value: "Structured Value",
  model_interpretation: "Interpretation",
  user_input: "User Input",
  unknown: "Evidence",
};

const VERIFICATION_STATUS_CLASSES: Record<string, string> = {
  verified: "border-success/35 bg-success/12 text-success",
  partially_verified: "border-warning/35 bg-warning/12 text-warning",
  contradicted: "border-destructive/35 bg-destructive/15 text-destructive",
  requires_review: "border-warning/35 bg-warning/12 text-warning",
  unverified: "border-border bg-muted/60 text-muted-foreground",
  unknown: "border-border bg-muted/60 text-muted-foreground",
};

export function EvidencePanel({
  evidence,
}: {
  evidence: readonly WorkspaceEvidenceDto[];
}) {
  return (
    <div className="flex flex-col gap-3 py-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-foreground">Evidence Ledger</p>
        <Badge variant="outline" className="font-mono tabular-nums">
          {evidence.length} {evidence.length === 1 ? "record" : "records"}
        </Badge>
      </div>

      {evidence.length === 0 ? (
        <p className="text-muted-foreground">
          No external searches, extracted webpages, or verified excerpts recorded yet.
        </p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {evidence.slice(0, 12).map((item) => {
            const safeUrl = isSafeHttpUrl(item.sourceUrl)
              ? item.sourceUrl
              : null;

            return (
              <li key={item.id} className="flex flex-col gap-1.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Badge variant="secondary" className="text-xs">
                    {CATEGORY_LABELS[item.category] ?? item.category}
                  </Badge>
                  <div className="flex items-center gap-1.5">
                    {item.truncated ? (
                      <Badge variant="outline" className="text-warning">
                        Truncated
                      </Badge>
                    ) : null}
                    <Badge
                      variant="outline"
                      className={cn(
                        "capitalize",
                        VERIFICATION_STATUS_CLASSES[item.verificationStatus] ??
                          "border-border text-muted-foreground"
                      )}
                    >
                      {item.verificationStatus.replaceAll("_", " ")}
                    </Badge>
                  </div>
                </div>

                {safeUrl ? (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 break-all font-medium text-primary-text underline-offset-4 hover:underline"
                  >
                    <span>{item.sourceTitle || safeUrl}</span>
                    <ExternalLink
                      className="size-3 shrink-0"
                      aria-hidden="true"
                    />
                  </a>
                ) : item.sourceTitle ? (
                  <p className="font-medium text-foreground">
                    {item.sourceTitle}
                  </p>
                ) : null}

                {item.excerpt ? (
                  <p className="line-clamp-3 leading-relaxed text-muted-foreground">
                    {item.excerpt}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
