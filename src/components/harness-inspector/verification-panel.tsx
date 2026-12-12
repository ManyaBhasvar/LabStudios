"use client";

import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { WorkspaceVerificationSummary } from "@/lib/runs/schemas";

export function VerificationPanel({
  verification,
}: {
  verification: WorkspaceVerificationSummary | null;
}) {
  if (!verification) {
    return (
      <div className="flex flex-col gap-2 border-t border-border py-4 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">
          Evidence-Based Verification
        </p>
        <p>
          Verification report is pending final completion evaluation. Runs cannot complete without passing artifact, source, and required criteria checks.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">
          Evidence-Based Verification
        </p>
        <Badge
          variant="outline"
          className={
            verification.status === "verified"
              ? "border-success/35 bg-success/12 text-success capitalize"
              : "border-warning/35 bg-warning/12 text-warning capitalize"
          }
        >
          {verification.status.replaceAll("_", " ")}
        </Badge>
      </div>

      <dl className="divide-y divide-border border-y border-border">
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Required Criteria Passed</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {verification.counts.criteriaSatisfied} /{" "}
            {verification.counts.requiredCriteriaEvaluated}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Claims Checked / Unsupported</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {verification.counts.claimsChecked} /{" "}
            {verification.counts.unsupportedClaims}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">
            Sources / Validated Artifacts
          </dt>
          <dd className="font-mono text-foreground tabular-nums">
            {verification.counts.sourcesRetrieved} /{" "}
            {verification.counts.artifactsValidated}
          </dd>
        </div>
      </dl>

      {verification.criteria.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {verification.criteria.map((c) => (
            <li key={c.criterionId} className="flex items-start gap-2">
              {c.status === "verified" ? (
                <CheckCircle2
                  className="mt-0.5 size-3.5 shrink-0 text-success"
                  aria-hidden="true"
                />
              ) : c.status === "contradicted" ? (
                <XCircle
                  className="mt-0.5 size-3.5 shrink-0 text-destructive"
                  aria-hidden="true"
                />
              ) : (
                <Clock
                  className="mt-0.5 size-3.5 shrink-0 text-warning"
                  aria-hidden="true"
                />
              )}
              <div className="flex flex-col gap-0.5">
                <span className="text-foreground">{c.description}</span>
                <span className="text-muted-foreground">{c.reason}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Structural workbook checks and excerpt provenance verify retrieved records; open semantic facts remain unverified or marked for review.
      </p>
    </div>
  );
}
