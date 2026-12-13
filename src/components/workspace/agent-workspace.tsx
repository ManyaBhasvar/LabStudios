"use client";

import { useState } from "react";
import { AlertCircle, Info } from "lucide-react";
import { HarnessInspector } from "@/components/harness-inspector/harness-inspector";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ArtifactSummary } from "@/components/workspace/artifact-summary";
import { ClarificationForm } from "@/components/workspace/clarification-form";
import { ExecutionControls } from "@/components/workspace/execution-controls";
import { ExecutionPlan } from "@/components/workspace/execution-plan";
import { ExecutionTimeline } from "@/components/workspace/execution-timeline";
import { ResultSummary } from "@/components/workspace/result-summary";
import { RunSidebar } from "@/components/workspace/run-sidebar";
import { RunStatusCard } from "@/components/workspace/run-status";
import { TaskComposer } from "@/components/workspace/task-composer";
import { WaitingStatePanel } from "@/components/workspace/waiting-state";
import { WorkspaceHeader } from "@/components/workspace/workspace-header";
import { useAgentRun } from "@/hooks/use-agent-run";
import { isRunTerminalStatus } from "@/lib/runs/client";
import type { WorkspaceInitialData } from "@/lib/runs/schemas";
import { cn } from "@/lib/utils";

function updateRunQueryParam(runId: string | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (runId) {
    url.searchParams.set("runId", runId);
  } else {
    url.searchParams.delete("runId");
  }
  window.history.replaceState(null, "", url.pathname + url.search);
}

export function AgentWorkspace({
  initialData,
}: {
  initialData: WorkspaceInitialData;
}) {
  const [mobileRunsOpen, setMobileRunsOpen] = useState(false);
  const [mobileView, setMobileView] = useState<"execution" | "inspector">(
    "execution"
  );

  const {
    runs,
    selectedRun,
    events,
    isStarting,
    isLoadingRun,
    isAdvancing,
    pendingControlAction,
    errorMessage,
    statusNotice,
    selectRun,
    startNewRunComposer,
    startRun,
    pauseRun,
    resumeRun,
    stopRun,
    submitInput,
    submitApprovalDecision,
    refreshSelectedRun,
  } = useAgentRun({
    agentId: initialData.agent.id,
    initialRuns: initialData.runs,
    initialSelectedRun: initialData.selectedRun,
  });

  async function handleSelectRun(runId: string) {
    setMobileRunsOpen(false);
    updateRunQueryParam(runId);
    await selectRun(runId);
  }

  function handleNewRun() {
    setMobileRunsOpen(false);
    updateRunQueryParam(null);
    startNewRunComposer();
  }

  async function handleStartRun(objective: string, clientSubmissionId: string) {
    const created = await startRun(objective, clientSubmissionId);
    if (created) {
      updateRunQueryParam(created.id);
    }
  }

  const executionSurface = (
    <div className="flex min-w-0 flex-col gap-5">
      {!selectedRun ? (
        <TaskComposer
          agent={initialData.agent}
          isStarting={isStarting}
          errorMessage={errorMessage}
          onStartRun={handleStartRun}
        />
      ) : (
        <>
          {errorMessage ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>Execution error</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          {statusNotice && !errorMessage ? (
            <Alert className="border-border bg-card">
              <Info className="size-4 text-primary-text" aria-hidden="true" />
              <AlertDescription className="text-xs text-muted-foreground">
                {statusNotice}
              </AlertDescription>
            </Alert>
          ) : null}

          <RunStatusCard run={selectedRun} isAdvancing={isAdvancing} />

          <ExecutionControls
            run={selectedRun}
            isAdvancing={isAdvancing}
            pendingAction={pendingControlAction}
            onPause={() => void pauseRun()}
            onResume={() => void resumeRun()}
            onStop={() => void stopRun()}
            onRefresh={() => void refreshSelectedRun()}
          />

          <section
            aria-label="Submitted run objective"
            className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-4"
          >
            <h2 className="text-xs font-medium text-muted-foreground">
              Objective
            </h2>
            <p className="max-w-[70ch] text-sm leading-relaxed text-foreground">
              {selectedRun.objective}
            </p>
          </section>

          <WaitingStatePanel
            run={selectedRun}
            isAdvancing={isAdvancing}
            isControlPending={pendingControlAction !== null}
            isApprovalSubmitting={pendingControlAction === "approval"}
            onResume={() => void resumeRun()}
            onApprovalDecision={async (approvalId, decision, reason) => {
              await submitApprovalDecision(approvalId, decision, reason);
            }}
          />

          {selectedRun.status === "awaiting_input" &&
          selectedRun.pendingQuestion ? (
            <ClarificationForm
              pendingQuestion={selectedRun.pendingQuestion}
              isSubmitting={pendingControlAction === "input"}
              onSubmitInput={submitInput}
            />
          ) : null}

          <ResultSummary run={selectedRun} />

          <ArtifactSummary
            artifacts={selectedRun.artifacts}
            verification={selectedRun.verification}
            onArtifactUnavailable={() => void refreshSelectedRun()}
          />

          <ExecutionPlan
            plan={selectedRun.plan}
            currentStage={selectedRun.currentStage}
            isTerminal={isRunTerminalStatus(selectedRun.status)}
          />

          <ExecutionTimeline
            runId={selectedRun.id}
            events={events}
            isAdvancing={isAdvancing}
            isPollingError={false}
          />
        </>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <WorkspaceHeader
        agent={initialData.agent}
        selectedRun={selectedRun}
        runsCount={runs.length}
        hasSelectedRun={selectedRun !== null}
        onNewRun={handleNewRun}
        onOpenMobileRuns={() => setMobileRunsOpen(true)}
      />

      {/* Compact panel switcher visible only below xl */}
      <div
        role="tablist"
        aria-label="Workspace view switcher"
        className="grid w-full grid-cols-2 rounded-lg bg-muted p-[3px] xl:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === "execution"}
          onClick={() => setMobileView("execution")}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            mobileView === "execution"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          Execution
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === "inspector"}
          onClick={() => setMobileView("inspector")}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            mobileView === "inspector"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          Harness Inspector
        </button>
      </div>

      {/* Single DOM instance: 3 columns on xl+, switched via mobileView below xl */}
      <div className="grid gap-5 xl:grid-cols-[240px_minmax(0,1fr)_320px]">
        <aside
          aria-label="Agent runs sidebar"
          className="hidden min-w-0 xl:block xl:max-h-[calc(100vh-10.5rem)] xl:overflow-y-auto xl:pr-1"
        >
          <RunSidebar
            runs={runs}
            selectedRunId={selectedRun?.id ?? null}
            onSelectRun={handleSelectRun}
            onNewRun={handleNewRun}
            isLoadingRun={isLoadingRun}
          />
        </aside>

        <div
          className={cn(
            "min-w-0 xl:max-h-[calc(100vh-10.5rem)] xl:overflow-y-auto xl:pr-1",
            mobileView !== "execution" && "hidden xl:block"
          )}
        >
          {executionSurface}
        </div>

        <aside
          aria-label="Dynamic Harness Inspector"
          className={cn(
            "min-w-0",
            mobileView !== "inspector" && "hidden xl:block"
          )}
        >
          <HarnessInspector agent={initialData.agent} run={selectedRun} />
        </aside>
      </div>

      <Sheet open={mobileRunsOpen} onOpenChange={setMobileRunsOpen}>
        <SheetContent side="left" className="w-72 p-4">
          <SheetHeader className="px-0 pb-3">
            <SheetTitle>Runs for {initialData.agent.name}</SheetTitle>
            <SheetDescription>
              Select a committed run or launch a new objective.
            </SheetDescription>
          </SheetHeader>
          <RunSidebar
            runs={runs}
            selectedRunId={selectedRun?.id ?? null}
            onSelectRun={handleSelectRun}
            onNewRun={handleNewRun}
            isLoadingRun={isLoadingRun}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
