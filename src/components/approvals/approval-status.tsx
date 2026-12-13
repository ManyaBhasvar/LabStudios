"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ApprovalExecutionStatus, ApprovalStatus } from "@/types/approval";

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  if (status === "consumed") {
    return (
      <Badge
        variant="outline"
        className="border-success/40 bg-success/15 text-success gap-1"
      >
        <CheckCircle2 className="size-3" aria-hidden="true" />
        <span>Consumed</span>
      </Badge>
    );
  }
  if (status === "approved") {
    return (
      <Badge
        variant="outline"
        className="border-info/40 bg-info/15 text-info gap-1"
      >
        <CheckCircle2 className="size-3" aria-hidden="true" />
        <span>Approved</span>
      </Badge>
    );
  }
  if (status === "rejected") {
    return (
      <Badge
        variant="outline"
        className="border-border bg-muted text-muted-foreground gap-1"
      >
        <XCircle className="size-3" aria-hidden="true" />
        <span>Rejected</span>
      </Badge>
    );
  }
  if (status === "expired") {
    return (
      <Badge
        variant="outline"
        className="border-warning/40 bg-warning/15 text-warning gap-1"
      >
        <Clock className="size-3" aria-hidden="true" />
        <span>Expired</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className="border-warning/45 bg-warning/15 text-warning gap-1"
    >
      <ShieldAlert className="size-3" aria-hidden="true" />
      <span>Pending Approval</span>
    </Badge>
  );
}

export function ExecutionOutcomeBadge({
  executionStatus,
}: {
  executionStatus: ApprovalExecutionStatus;
}) {
  if (executionStatus === "succeeded") {
    return (
      <Badge
        variant="outline"
        className="border-success/40 bg-success/15 text-success gap-1"
      >
        <CheckCircle2 className="size-3" aria-hidden="true" />
        <span>Executed: Deleted</span>
      </Badge>
    );
  }

  if (executionStatus === "outcome_unknown") {
    return (
      <Badge
        variant="outline"
        className="border-warning/45 bg-warning/15 text-warning gap-1"
      >
        <AlertTriangle className="size-3" aria-hidden="true" />
        <span>Outcome Uncertain</span>
      </Badge>
    );
  }

  if (executionStatus === "failed") {
    return (
      <Badge
        variant="outline"
        className="border-destructive/45 bg-destructive/15 text-destructive gap-1"
      >
        <XCircle className="size-3" aria-hidden="true" />
        <span>Execution Failed</span>
      </Badge>
    );
  }

  if (executionStatus === "started") {
    return (
      <Badge
        variant="outline"
        className="border-info/40 bg-info/15 text-info gap-1"
      >
        <Clock className="size-3" aria-hidden="true" />
        <span>Deletion In Progress</span>
      </Badge>
    );
  }

  return (
    <Badge variant="outline" className="text-muted-foreground gap-1">
      <Clock className="size-3" aria-hidden="true" />
      <span>Not Executed</span>
    </Badge>
  );
}
