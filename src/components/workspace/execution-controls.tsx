"use client";

import { useState } from "react";
import { Loader2, Pause, Play, RefreshCw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isRunTerminalStatus } from "@/lib/runs/client";
import type { WorkspaceRunDetail } from "@/lib/runs/schemas";

export function ExecutionControls({
  run,
  isAdvancing,
  pendingAction,
  onPause,
  onResume,
  onStop,
  onRefresh,
}: {
  run: WorkspaceRunDetail;
  isAdvancing: boolean;
  pendingAction: "pause" | "resume" | "stop" | "input" | "approval" | null;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onRefresh: () => void;
}) {
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);

  const isTerminal = isRunTerminalStatus(run.status);
  const canPause =
    (run.status === "running" || run.status === "pending") &&
    !run.cancellationRequested &&
    pendingAction === null;

  const canResume =
    (run.status === "paused" ||
      (run.status === "running" && run.isPossiblyInterrupted && !isAdvancing) ||
      (run.status === "pending" && !isAdvancing)) &&
    !isTerminal &&
    pendingAction === null;

  const canStop = !isTerminal && pendingAction === null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canPause ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onPause}
          >
            <Pause data-icon="inline-start" aria-hidden="true" />
            <span>Pause Execution</span>
          </Button>
        ) : null}

        {pendingAction === "pause" ? (
          <Button type="button" variant="outline" size="sm" disabled>
            <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
            <span>Pausing...</span>
          </Button>
        ) : null}

        {canResume ? (
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={onResume}
          >
            <Play data-icon="inline-start" aria-hidden="true" />
            <span>Resume Execution</span>
          </Button>
        ) : null}

        {pendingAction === "resume" ? (
          <Button type="button" variant="default" size="sm" disabled>
            <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
            <span>Resuming...</span>
          </Button>
        ) : null}

        {!isTerminal ? (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={!canStop}
            onClick={() => setConfirmStopOpen(true)}
          >
            {pendingAction === "stop" ? (
              <>
                <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
                <span>Stopping...</span>
              </>
            ) : (
              <>
                <Square data-icon="inline-start" aria-hidden="true" />
                <span>Stop Run</span>
              </>
            )}
          </Button>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pendingAction !== null}
          onClick={onRefresh}
        >
          <RefreshCw data-icon="inline-start" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      <Dialog open={confirmStopOpen} onOpenChange={setConfirmStopOpen}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Stop this agent run?</DialogTitle>
            <DialogDescription>
              Stopping marks the run permanently stopped once any active in-flight operation finishes. Previously committed steps and artifacts remain preserved, and stopped runs cannot be resumed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmStopOpen(false)}
            >
              Keep Running
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmStopOpen(false);
                onStop();
              }}
            >
              Confirm Stop Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
