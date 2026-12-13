"use client";

import { useEffect, useRef, useState } from "react";
import { animate, createScope } from "animejs";
import {
  AlertTriangle,
  FileText,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { ApprovalConfirmationDialog } from "@/components/approvals/approval-confirmation-dialog";
import {
  ApprovalStatusBadge,
  ExecutionOutcomeBadge,
} from "@/components/approvals/approval-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { WorkspaceApprovalRecordDto } from "@/lib/approvals/schemas";
import { formatRelativeOrShortDate } from "@/lib/dashboard/formatters";
import { cn } from "@/lib/utils";

export function ApprovalCard({
  approval,
  isSubmitting,
  onDecision,
}: {
  approval: WorkspaceApprovalRecordDto;
  isSubmitting: boolean;
  onDecision: (
    approvalId: string,
    decision: "approved" | "rejected",
    reason?: string
  ) => Promise<void> | void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [decisionNote, setDecisionNote] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scope = createScope({
      root: containerRef,
      mediaQueries: { reducedMotion: "(prefers-reduced-motion: reduce)" },
    }).add((self) => {
      if (self?.matches.reducedMotion) return;
      animate(el, {
        opacity: [0, 1],
        y: [6, 0],
        duration: 200,
        ease: "out(2)",
      });
    });

    return () => scope.revert();
  }, [approval.id, approval.status, approval.executionStatus]);

  const isPendingActionable = approval.status === "pending";
  const targetName = approval.targetArtifact?.fileName ?? approval.targetResource;
  const targetFormat = approval.targetArtifact?.fileFormat
    ? approval.targetArtifact.fileFormat.toUpperCase()
    : null;

  const isUncertainOrFailed =
    approval.requiresManualReview ||
    approval.executionStatus === "outcome_unknown" ||
    approval.executionStatus === "failed";

  return (
    <>
      <section
        ref={containerRef}
        aria-label="Protected action human approval request"
        className={cn(
          "flex flex-col gap-3 rounded-lg border bg-card p-4 text-xs",
          isPendingActionable || isUncertainOrFailed
            ? "border-warning/55"
            : "border-border"
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert
              className={cn(
                "size-4 shrink-0",
                isPendingActionable || isUncertainOrFailed
                  ? "text-warning"
                  : "text-primary-text"
              )}
              aria-hidden="true"
            />
            <div className="flex flex-col gap-0.5">
              <h2 className="text-sm font-semibold text-foreground">
                {isPendingActionable
                  ? "Human Authorization Required"
                  : "Protected Action Outcome"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {approval.actionDescription}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className="border-destructive/40 bg-destructive/12 text-destructive gap-1"
            >
              <AlertTriangle className="size-3" aria-hidden="true" />
              <span>Destructive</span>
            </Badge>
            <ApprovalStatusBadge status={approval.status} />
            {approval.status !== "pending" ? (
              <ExecutionOutcomeBadge
                executionStatus={approval.executionStatus}
              />
            ) : null}
          </div>
        </div>

        <dl className="grid gap-2.5 border-y border-border py-3 sm:grid-cols-2">
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Protected Action
            </dt>
            <dd className="font-mono text-foreground">
              {approval.protectedAction}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Target Artifact
            </dt>
            <dd className="flex min-w-0 items-center gap-1.5 font-mono text-foreground">
              <FileText
                className="size-3.5 shrink-0 text-primary-text"
                aria-hidden="true"
              />
              <span className="truncate">{targetName}</span>
              {targetFormat ? (
                <Badge variant="outline" className="shrink-0 text-xs">
                  {targetFormat}
                </Badge>
              ) : null}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Approval & Run
            </dt>
            <dd className="font-mono text-muted-foreground">
              {approval.id.slice(0, 8)} • Run {approval.runId.slice(0, 8)}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">
              Requested / Expires
            </dt>
            <dd className="font-mono text-muted-foreground tabular-nums">
              {formatRelativeOrShortDate(approval.createdAt)} →{" "}
              {formatRelativeOrShortDate(approval.expiresAt)}
            </dd>
          </div>
        </dl>

        <div className="flex flex-col gap-1 text-xs">
          <p className="font-medium text-foreground">
            Reason: <span className="font-normal text-muted-foreground">{approval.requestReason}</span>
          </p>
          <p className="leading-relaxed text-muted-foreground">
            {isPendingActionable
              ? approval.consequenceSummary
              : approval.outcomeSummary}
          </p>
          {approval.decisionReason ? (
            <p className="text-muted-foreground">
              Decision note:{" "}
              <span className="text-foreground">{approval.decisionReason}</span>
            </p>
          ) : null}
        </div>

        {isPendingActionable ? (
          <div className="flex flex-col gap-3 border-t border-border/80 pt-3">
            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor={`approval-note-${approval.id}`}
                className="text-xs font-medium text-muted-foreground"
              >
                Decision Note (Optional)
              </Label>
              <Input
                id={`approval-note-${approval.id}`}
                type="text"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                maxLength={500}
                disabled={isSubmitting}
                placeholder="Optional audit note explaining why you approved or rejected..."
                className="h-8 bg-background text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSubmitting}
                onClick={() =>
                  void onDecision(approval.id, "rejected", decisionNote)
                }
              >
                {isSubmitting ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
                ) : (
                  <XCircle data-icon="inline-start" aria-hidden="true" />
                )}
                <span>Reject</span>
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={isSubmitting}
                onClick={() => setConfirmOpen(true)}
              >
                <ShieldCheck data-icon="inline-start" aria-hidden="true" />
                <span>Review and Approve</span>
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <ApprovalConfirmationDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        approval={approval}
        isSubmitting={isSubmitting}
        onConfirmApprove={() => {
          setConfirmOpen(false);
          void onDecision(approval.id, "approved", decisionNote);
        }}
      />
    </>
  );
}
