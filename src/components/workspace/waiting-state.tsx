"use client";

import { AlertTriangle, PauseCircle, Play, ShieldAlert } from "lucide-react";
import { ApprovalCard } from "@/components/approvals/approval-card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { WorkspaceRunDetail } from "@/lib/runs/schemas";

export function WaitingStatePanel({
  run,
  isAdvancing,
  isControlPending,
  isApprovalSubmitting = false,
  onResume,
  onApprovalDecision,
}: {
  run: WorkspaceRunDetail;
  isAdvancing: boolean;
  isControlPending: boolean;
  isApprovalSubmitting?: boolean;
  onResume: () => void;
  onApprovalDecision?: (
    approvalId: string,
    decision: "approved" | "rejected",
    reason?: string
  ) => Promise<void> | void;
}) {
  const actionableApproval =
    run.approvals.find((a) => a.status === "pending") ??
    run.approvals.find(
      (a) =>
        a.requiresManualReview ||
        a.executionStatus === "outcome_unknown" ||
        a.executionStatus === "failed"
    ) ??
    null;

  if (actionableApproval && onApprovalDecision) {
    return (
      <ApprovalCard
        approval={actionableApproval}
        isSubmitting={isApprovalSubmitting}
        onDecision={onApprovalDecision}
      />
    );
  }

  if (run.status === "awaiting_approval") {
    const expiredOrRecent =
      run.approvals.length > 0
        ? run.approvals[run.approvals.length - 1]
        : null;
    if (expiredOrRecent && onApprovalDecision) {
      return (
        <ApprovalCard
          approval={expiredOrRecent}
          isSubmitting={isApprovalSubmitting}
          onDecision={onApprovalDecision}
        />
      );
    }

    return (
      <Alert className="border-warning/40 bg-warning/10 text-foreground">
        <ShieldAlert className="size-4 text-warning" aria-hidden="true" />
        <AlertTitle>Waiting for Human Approval</AlertTitle>
        <AlertDescription className="flex flex-col gap-2 text-xs text-muted-foreground">
          <p className="text-foreground">
            {run.pendingApproval?.summary ??
              "A protected destructive operation requires explicit human authorization before execution can proceed."}
          </p>
          {run.pendingApproval ? (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Badge variant="outline" className="font-mono text-xs">
                Tool: {run.pendingApproval.toolId}
              </Badge>
              <Badge variant="outline" className="font-mono text-xs">
                Target:{" "}
                {run.pendingApproval.targetFileName ??
                  run.pendingApproval.targetResource}
              </Badge>
              <Badge variant="secondary" className="font-mono text-xs">
                Status: {run.pendingApproval.status}
              </Badge>
            </div>
          ) : null}
          <p>
            Auto-advancement has halted cleanly without bypassing the Safety Kernel.
          </p>
        </AlertDescription>
      </Alert>
    );
  }

  if (run.isPossiblyInterrupted && !isAdvancing) {
    return (
      <Alert className="border-warning/40 bg-warning/10 text-foreground">
        <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
        <AlertTitle>Execution Interrupted Before Completion</AlertTitle>
        <AlertDescription className="flex flex-col gap-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span className="max-w-[65ch]">
            Runs advance while the Workspace session drives bounded steps. Committed checkpoints up to step{" "}
            <strong className="font-mono text-foreground">
              #{run.recovery.completedStepIndex}
            </strong>{" "}
            are saved and ready to reconcile.
          </span>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={isControlPending}
            onClick={onResume}
            className="shrink-0"
          >
            <Play data-icon="inline-start" aria-hidden="true" />
            <span>Resume Execution</span>
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (run.status === "paused") {
    const quotaReason =
      run.resources.quotaNotices.length > 0
        ? run.resources.quotaNotices[run.resources.quotaNotices.length - 1]
        : null;

    return (
      <Alert className="border-border bg-card text-foreground">
        <PauseCircle className="size-4 text-warning" aria-hidden="true" />
        <AlertTitle>
          {quotaReason
            ? "Paused by Resource Governor / Quota Limit"
            : "Execution Paused"}
        </AlertTitle>
        <AlertDescription className="flex flex-col gap-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span className="max-w-[65ch]">
            {quotaReason ??
              "All completed steps, observations, evidence, and budget counters remain persisted safely."}
          </span>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={isControlPending}
            onClick={onResume}
            className="shrink-0"
          >
            <Play data-icon="inline-start" aria-hidden="true" />
            <span>Resume Execution</span>
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  return null;
}
