"use client";

import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { WorkspaceApprovalRecordDto } from "@/lib/approvals/schemas";

export function ApprovalConfirmationDialog({
  open,
  onOpenChange,
  approval,
  isSubmitting,
  onConfirmApprove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  approval: WorkspaceApprovalRecordDto;
  isSubmitting: boolean;
  onConfirmApprove: () => void;
}) {
  const targetLabel =
    approval.targetArtifact?.fileName ?? approval.targetResource;
  const targetFormat = approval.targetArtifact?.fileFormat
    ? approval.targetArtifact.fileFormat.toUpperCase()
    : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isSubmitting) {
          onOpenChange(nextOpen);
        }
      }}
    >
      <DialogContent
        showCloseButton={!isSubmitting}
        className="border border-border bg-card shadow-2xl sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-foreground">
            <AlertTriangle
              className="size-4 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <span>Confirm Permanent Artifact Deletion</span>
          </DialogTitle>
          <DialogDescription>
            This authorization permits executing only{" "}
            <strong className="font-mono text-foreground">
              {approval.protectedAction}
            </strong>{" "}
            for this single request. Closing or canceling preserves the file.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2.5 rounded-lg border border-destructive/35 bg-destructive/10 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-muted-foreground">
              Target File
            </span>
            <span className="break-all font-mono font-semibold text-foreground">
              {targetLabel}
              {targetFormat ? ` (${targetFormat})` : ""}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-muted-foreground">
              Approval Binding
            </span>
            <span className="font-mono text-muted-foreground">
              {approval.id.slice(0, 8)} • Run {approval.runId.slice(0, 8)}
            </span>
          </div>
          <p className="leading-relaxed text-muted-foreground">
            The stored file will be permanently removed from private storage and
            will no longer be downloadable. Audit records remain marked as
            deleted, and autonomous deletion stays disabled for future actions.
          </p>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={isSubmitting}
            onClick={() => onOpenChange(false)}
          >
            Cancel (Keep Artifact)
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isSubmitting}
            onClick={onConfirmApprove}
            className="border border-destructive/55 bg-destructive/25 text-foreground hover:bg-destructive/35"
          >
            <Trash2 data-icon="inline-start" aria-hidden="true" />
            <span>Confirm Permanent Deletion</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
