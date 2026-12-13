"use client";

import {
  ApprovalStatusBadge,
  ExecutionOutcomeBadge,
} from "@/components/approvals/approval-status";
import { Badge } from "@/components/ui/badge";
import type { WorkspaceApprovalRecordDto } from "@/lib/approvals/schemas";
import { formatRelativeOrShortDate } from "@/lib/dashboard/formatters";

export function ApprovalHistory({
  approvals,
}: {
  approvals: readonly WorkspaceApprovalRecordDto[];
}) {
  return (
    <div className="flex flex-col gap-2.5 border-t border-border pt-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-foreground">Approval Audit Trail</p>
        <Badge variant="outline" className="font-mono text-xs tabular-nums">
          {approvals.length}
        </Badge>
      </div>

      {approvals.length === 0 ? (
        <p className="text-muted-foreground">
          No protected approval requests recorded in this run.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {approvals.map((app) => (
            <li
              key={app.id}
              className="flex flex-col gap-1.5 rounded-md border border-border bg-background/60 p-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-mono font-medium text-foreground">
                  {app.protectedAction}
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <ApprovalStatusBadge status={app.status} />
                  {app.status !== "pending" ? (
                    <ExecutionOutcomeBadge
                      executionStatus={app.executionStatus}
                    />
                  ) : null}
                </div>
              </div>

              <p className="truncate font-mono text-xs text-muted-foreground">
                Target: {app.targetArtifact?.fileName ?? app.targetResource}
              </p>

              <p className="leading-relaxed text-muted-foreground">
                {app.outcomeSummary}
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-muted-foreground">
                <span>Req: {formatRelativeOrShortDate(app.createdAt)}</span>
                {app.decidedAt ? (
                  <span>Decided: {formatRelativeOrShortDate(app.decidedAt)}</span>
                ) : (
                  <span>Exp: {formatRelativeOrShortDate(app.expiresAt)}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
