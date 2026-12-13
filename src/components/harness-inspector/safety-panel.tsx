"use client";

import { Lock, ShieldCheck } from "lucide-react";
import { ApprovalHistory } from "@/components/approvals/approval-history";
import { Badge } from "@/components/ui/badge";
import type { WorkspaceApprovalRecordDto } from "@/lib/approvals/schemas";
import type {
  WorkspaceApprovalSummary,
  WorkspaceSafetySummary,
} from "@/lib/runs/schemas";

export function SafetyPanel({
  safety,
  pendingApproval,
  approvals = [],
}: {
  safety: WorkspaceSafetySummary;
  pendingApproval: WorkspaceApprovalSummary | null;
  approvals?: readonly WorkspaceApprovalRecordDto[];
}) {
  const totalBlocked =
    safety.policyViolationCount + safety.unsafeActionsBlockedCount;

  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">Safety Kernel</p>
        <Badge variant="outline" className="text-xs">
          <Lock className="size-3" aria-hidden="true" />
          <span>Immutable boundaries</span>
        </Badge>
      </div>

      <dl className="divide-y divide-border border-y border-border">
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Autonomous Destructive Ops</dt>
          <dd className="font-medium text-success">Disabled</dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Blocked Policy Violations</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {safety.policyViolationCount}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Blocked Unsafe Tools</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {safety.unsafeActionsBlockedCount}
          </dd>
        </div>
      </dl>

      {pendingApproval ? (
        <div className="rounded-md bg-warning/10 p-2.5 text-foreground">
          <p className="font-medium">
            Pending Human Authorization ({pendingApproval.toolId})
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {pendingApproval.summary}
          </p>
        </div>
      ) : null}

      {totalBlocked === 0 && !pendingApproval ? (
        <div className="flex items-center gap-2 text-muted-foreground">
          <ShieldCheck
            className="size-3.5 shrink-0 text-success"
            aria-hidden="true"
          />
          <span>No policy violations or unsafe actions recorded.</span>
        </div>
      ) : safety.incidents.length > 0 ? (
        <ul className="flex flex-col gap-1.5 text-destructive">
          {safety.incidents.slice(-4).map((inc, i) => (
            <li key={`${inc.eventType}-${i}`}>• {inc.message}</li>
          ))}
        </ul>
      ) : null}

      <ApprovalHistory approvals={approvals} />
    </div>
  );
}
