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

  const structuralIds = new Set([
    "required_artifact_xlsx",
    "required_artifact_md",
    "xlsx_structure_integrity",
    "objective_deliverable_format",
  ]);
  const unresolved = verification.criteria.filter(
    (c) => c.required && c.status !== "verified"
  );

  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">
          Final Persisted Verification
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

      {unresolved.length > 0 ? (
        <div className="flex flex-col gap-1 rounded-lg border border-warning/35 bg-warning/10 p-2.5">
          <p className="font-medium text-foreground">Unresolved requirements</p>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-muted-foreground">
            {unresolved.map((c) => (
              <li key={`unresolved-${c.criterionId}`}>{c.reason}</li>
            ))}
          </ul>
        </div>
      ) : null}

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
                <span className="text-foreground">
                  {c.description}
                  {structuralIds.has(c.criterionId) ? (
                    <span className="ml-2 rounded-full border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                      Preliminary structural
                    </span>
                  ) : null}
                </span>
                <span className="text-muted-foreground">{c.reason}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="text-xs text-muted-foreground">
        This panel shows the final persisted assessment for the run. Preliminary
        structural checks confirm file integrity only. They never prove that an
        objective quantity, deadline or source requirement is satisfied.
      </p>
    </div>
  );
}
