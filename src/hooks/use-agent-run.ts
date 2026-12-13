"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  advanceRunRequest,
  computeBoundedRetryDelayMs,
  createRunRequest,
  fetchRunDetail,
  isPermanentRunErrorStatus,
  isRunAdvanceableStatus,
  isRunTerminalStatus,
  listRunsForAgent,
  pauseRunRequest,
  resumeRunRequest,
  RunApiClientError,
  runDetailToSummary,
  stopRunRequest,
  submitApprovalDecisionRequest,
  submitRunInputRequest,
} from "@/lib/runs/client";
import type {
  WorkspaceRunDetail,
  WorkspaceRunSummary,
} from "@/lib/runs/schemas";
import { useRunEvents } from "@/hooks/use-run-events";

const MAX_TRANSIENT_ADVANCE_RETRIES = 4;

export function useAgentRun(params: {
  agentId: string;
  initialRuns: readonly WorkspaceRunSummary[];
  initialSelectedRun: WorkspaceRunDetail | null;
}) {
  const { agentId, initialRuns, initialSelectedRun } = params;

  const [runs, setRuns] = useState<WorkspaceRunSummary[]>(() => [
    ...initialRuns,
  ]);
  const [selectedRun, setSelectedRun] = useState<WorkspaceRunDetail | null>(
    initialSelectedRun
  );
  const [isStarting, setIsStarting] = useState(false);
  const [isLoadingRun, setIsLoadingRun] = useState(false);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [pendingControlAction, setPendingControlAction] = useState<
    "pause" | "resume" | "stop" | "input" | "approval" | null
  >(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isAutoLoopActive, setIsAutoLoopActive] = useState(false);

  const epochRef = useRef(0);
  const inFlightAdvanceRef = useRef(false);
  const autoLoopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transientRetriesRef = useRef(0);
  const pauseRequestedRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const mountedRef = useRef(true);
  const activeRunAbortRef = useRef<AbortController | null>(null);
  const executeAdvanceRef = useRef<
    ((runId: string, expectedEpoch: number) => Promise<void>) | null
  >(null);

  const { events, syncEvents } = useRunEvents({
    runId: selectedRun?.id ?? null,
    initialEvents: selectedRun?.events ?? [],
    pollingEnabled:
      Boolean(selectedRun) &&
      !isRunTerminalStatus(selectedRun!.status) &&
      pendingControlAction !== "stop" &&
      (isAdvancing || isAutoLoopActive),
  });

  const clearScheduledAdvance = useCallback(() => {
    if (autoLoopTimerRef.current) {
      clearTimeout(autoLoopTimerRef.current);
      autoLoopTimerRef.current = null;
    }
  }, []);

  const upsertRunSummary = useCallback((detail: WorkspaceRunDetail) => {
    const nextSummary = runDetailToSummary(detail);
    setRuns((prev) => {
      const idx = prev.findIndex((r) => r.id === nextSummary.id);
      if (idx === -1) {
        return [nextSummary, ...prev];
      }
      const clone = [...prev];
      clone[idx] = nextSummary;
      return clone;
    });
  }, []);

  const commitRunToState = useCallback(
    (detail: WorkspaceRunDetail) => {
      setSelectedRun(detail);
      upsertRunSummary(detail);
      syncEvents(detail.id, detail.events);
    },
    [syncEvents, upsertRunSummary]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
      clearScheduledAdvance();
      activeRunAbortRef.current?.abort();
    };
  }, [clearScheduledAdvance]);

  // QA-03: Revalidate reopened run metadata/status from authoritative no-store API
  // on initial mount or RSC prop changes (guards against Next.js client Router Cache
  // serving an older active snapshot after client-side navigation from History).
  // Never auto-starts or auto-resumes execution.
  useEffect(() => {
    const expectedEpoch = epochRef.current;
    let cancelled = false;

    void listRunsForAgent(agentId)
      .then((freshList) => {
        if (
          cancelled ||
          !mountedRef.current ||
          epochRef.current !== expectedEpoch ||
          inFlightAdvanceRef.current
        ) {
          return;
        }
        setRuns(freshList);
      })
      .catch(() => {});

    const targetRunId = initialSelectedRun?.id;
    if (!targetRunId) {
      return () => {
        cancelled = true;
      };
    }

    void fetchRunDetail(targetRunId)
      .then((fresh) => {
        if (
          cancelled ||
          !mountedRef.current ||
          epochRef.current !== expectedEpoch ||
          inFlightAdvanceRef.current
        ) {
          return;
        }
        commitRunToState(fresh);
      })
      .catch(() => {
        // Keep initial SSR data intact if transient network error occurs
      });

    return () => {
      cancelled = true;
    };
  }, [
    agentId,
    commitRunToState,
    initialSelectedRun?.id,
    initialSelectedRun?.updatedAt,
  ]);

  // QA-01: Watch pending pause/stop settlements when no client advance fetch holds the loop
  // (e.g., after a browser refresh while an in-flight operation settles or lease expires).
  useEffect(() => {
    if (
      !selectedRun ||
      selectedRun.status !== "running" ||
      !selectedRun.cancellationRequested ||
      isAdvancing ||
      pendingControlAction !== null
    ) {
      return;
    }

    const targetRunId = selectedRun.id;
    const expectedEpoch = epochRef.current;
    const timer = setInterval(() => {
      if (
        !mountedRef.current ||
        epochRef.current !== expectedEpoch ||
        inFlightAdvanceRef.current
      ) {
        return;
      }
      void fetchRunDetail(targetRunId)
        .then((latest) => {
          if (mountedRef.current && epochRef.current === expectedEpoch) {
            commitRunToState(latest);
            if (latest.status === "paused") {
              setStatusNotice("Execution paused. Committed progress is preserved.");
            }
          }
        })
        .catch(() => {});
    }, 1200);

    return () => {
      clearInterval(timer);
    };
  }, [
    commitRunToState,
    isAdvancing,
    pendingControlAction,
    selectedRun,
  ]);

  const scheduleNextAdvance = useCallback(
    (runId: string, delayMs: number, expectedEpoch: number) => {
      clearScheduledAdvance();
      autoLoopTimerRef.current = setTimeout(() => {
        void executeAdvanceRef.current?.(runId, expectedEpoch);
      }, delayMs);
    },
    [clearScheduledAdvance]
  );

  const executeSingleAdvance = useCallback(
    async (runId: string, expectedEpoch: number) => {
      if (
        !mountedRef.current ||
        epochRef.current !== expectedEpoch ||
        inFlightAdvanceRef.current ||
        pauseRequestedRef.current ||
        stopRequestedRef.current
      ) {
        return;
      }

      inFlightAdvanceRef.current = true;
      setIsAdvancing(true);
      setIsAutoLoopActive(true);

      const controller = new AbortController();
      activeRunAbortRef.current = controller;

      try {
        const result = await advanceRunRequest(runId, controller.signal);

        if (!mountedRef.current || epochRef.current !== expectedEpoch) {
          return;
        }

        commitRunToState(result.run);

        if (result.outcome === "lease_conflict") {
          transientRetriesRef.current += 1;
          if (transientRetriesRef.current <= MAX_TRANSIENT_ADVANCE_RETRIES) {
            setStatusNotice(
              "Execution lease active; backing off before checking next step."
            );
            scheduleNextAdvance(
              runId,
              computeBoundedRetryDelayMs(
                transientRetriesRef.current,
                result.retryAfterMs
              ),
              expectedEpoch
            );
            return;
          }
          setIsAutoLoopActive(false);
          setStatusNotice(
            "Another execution step held the lease. Click Refresh or Resume when ready."
          );
          return;
        }

        transientRetriesRef.current = 0;

        if (
          stopRequestedRef.current ||
          pauseRequestedRef.current ||
          !isRunAdvanceableStatus(result.run.status) ||
          isRunTerminalStatus(result.run.status)
        ) {
          setIsAutoLoopActive(false);
          if (result.run.status === "paused") {
            setStatusNotice(result.message);
          } else if (result.run.status === "awaiting_input") {
            setStatusNotice("Clarification required from user before continuing.");
          } else if (result.run.status === "awaiting_approval") {
            setStatusNotice(
              "Execution paused awaiting explicit human approval."
            );
          } else {
            setStatusNotice(null);
          }
          return;
        }

        setStatusNotice(null);
        scheduleNextAdvance(runId, 250, expectedEpoch);
      } catch (err) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          epochRef.current !== expectedEpoch
        ) {
          return;
        }

        if (err instanceof RunApiClientError) {
          if (isPermanentRunErrorStatus(err.status) || err.status === 409) {
            setIsAutoLoopActive(false);
            setErrorMessage(err.message);
            // Refresh authoritative state after 409 state conflict
            try {
              const latest = await fetchRunDetail(runId);
              if (mountedRef.current && epochRef.current === expectedEpoch) {
                commitRunToState(latest);
              }
            } catch {
              // Keep primary error message
            }
            return;
          }
        }

        transientRetriesRef.current += 1;
        if (transientRetriesRef.current <= MAX_TRANSIENT_ADVANCE_RETRIES) {
          const delay = computeBoundedRetryDelayMs(transientRetriesRef.current);
          setStatusNotice(
            `Temporary communication issue while advancing. Retrying safely in ${(delay / 1000).toFixed(1)}s...`
          );
          scheduleNextAdvance(runId, delay, expectedEpoch);
        } else {
          setIsAutoLoopActive(false);
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Repeated communication failures halted automatic stepping. Use Resume Execution to recover from the last saved checkpoint."
          );
        }
      } finally {
        inFlightAdvanceRef.current = false;
        if (mountedRef.current && epochRef.current === expectedEpoch) {
          setIsAdvancing(false);
        }
      }
    },
    [commitRunToState, scheduleNextAdvance]
  );

  useEffect(() => {
    executeAdvanceRef.current = executeSingleAdvance;
  }, [executeSingleAdvance]);

  const selectRun = useCallback(
    async (runId: string) => {
      epochRef.current += 1;
      const myEpoch = epochRef.current;
      clearScheduledAdvance();
      activeRunAbortRef.current?.abort();
      inFlightAdvanceRef.current = false;
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      transientRetriesRef.current = 0;

      setIsAutoLoopActive(false);
      setIsAdvancing(false);
      setErrorMessage(null);
      setStatusNotice(null);
      setIsLoadingRun(true);

      try {
        const detail = await fetchRunDetail(runId);
        if (!mountedRef.current || epochRef.current !== myEpoch) {
          return;
        }
        commitRunToState(detail);
      } catch (err) {
        if (!mountedRef.current || epochRef.current !== myEpoch) {
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Unable to load selected run details."
        );
      } finally {
        if (mountedRef.current && epochRef.current === myEpoch) {
          setIsLoadingRun(false);
        }
      }
    },
    [clearScheduledAdvance, commitRunToState]
  );

  const startNewRunComposer = useCallback(() => {
    epochRef.current += 1;
    clearScheduledAdvance();
    activeRunAbortRef.current?.abort();
    inFlightAdvanceRef.current = false;
    pauseRequestedRef.current = false;
    stopRequestedRef.current = false;
    transientRetriesRef.current = 0;

    setSelectedRun(null);
    setIsAutoLoopActive(false);
    setIsAdvancing(false);
    setErrorMessage(null);
    setStatusNotice(null);
    syncEvents(null, []);
  }, [clearScheduledAdvance, syncEvents]);

  const startRun = useCallback(
    async (objective: string, clientSubmissionId?: string) => {
      if (isStarting) {
        return null;
      }
      epochRef.current += 1;
      const myEpoch = epochRef.current;
      clearScheduledAdvance();
      activeRunAbortRef.current?.abort();
      inFlightAdvanceRef.current = false;
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      transientRetriesRef.current = 0;

      setErrorMessage(null);
      setStatusNotice(null);
      setIsStarting(true);

      try {
        const result = await createRunRequest({
          agentId,
          objective,
          ...(clientSubmissionId ? { clientSubmissionId } : {}),
        });
        if (!mountedRef.current || epochRef.current !== myEpoch) {
          return null;
        }

        commitRunToState(result.run);

        if (isRunAdvanceableStatus(result.run.status)) {
          scheduleNextAdvance(result.run.id, 120, myEpoch);
        }
        return result.run;
      } catch (err) {
        if (!mountedRef.current || epochRef.current !== myEpoch) {
          return null;
        }
        setErrorMessage(
          err instanceof Error ? err.message : "Unable to start execution."
        );
        return null;
      } finally {
        if (mountedRef.current && epochRef.current === myEpoch) {
          setIsStarting(false);
        }
      }
    },
    [agentId, clearScheduledAdvance, commitRunToState, isStarting, scheduleNextAdvance]
  );

  const pauseRun = useCallback(async () => {
    if (!selectedRun || pendingControlAction) {
      return;
    }
    const targetRunId = selectedRun.id;
    const expectedEpoch = epochRef.current;

    pauseRequestedRef.current = true;
    clearScheduledAdvance();
    setIsAutoLoopActive(false);
    setPendingControlAction("pause");
    setErrorMessage(null);

    if (inFlightAdvanceRef.current) {
      setStatusNotice(
        "Pause requested — waiting for the current step to finish safely."
      );
    }

    try {
      const updated = await pauseRunRequest(targetRunId);
      if (!mountedRef.current || epochRef.current !== expectedEpoch) {
        return;
      }
      commitRunToState(updated);
      setStatusNotice(
        updated.status === "paused"
          ? "Execution paused. Committed progress is preserved."
          : "Pause flag recorded; active step will pause upon commit."
      );
    } catch (err) {
      if (mountedRef.current && epochRef.current === expectedEpoch) {
        pauseRequestedRef.current = false;
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to pause execution."
        );
      }
    } finally {
      if (mountedRef.current && epochRef.current === expectedEpoch) {
        setPendingControlAction(null);
      }
    }
  }, [clearScheduledAdvance, commitRunToState, pendingControlAction, selectedRun]);

  const resumeRun = useCallback(async () => {
    if (!selectedRun || pendingControlAction) {
      return;
    }
    const targetRunId = selectedRun.id;
    const expectedEpoch = epochRef.current;

    pauseRequestedRef.current = false;
    stopRequestedRef.current = false;
    transientRetriesRef.current = 0;
    clearScheduledAdvance();

    setPendingControlAction("resume");
    setErrorMessage(null);
    setStatusNotice("Resuming execution from latest verified checkpoint...");

    try {
      const result = await resumeRunRequest(targetRunId);
      if (!mountedRef.current || epochRef.current !== expectedEpoch) {
        return;
      }
      commitRunToState(result.run);

      if (
        isRunAdvanceableStatus(result.run.status) &&
        !isRunTerminalStatus(result.run.status)
      ) {
        setStatusNotice(null);
        scheduleNextAdvance(targetRunId, 250, expectedEpoch);
      } else {
        setStatusNotice(result.message);
      }
    } catch (err) {
      if (mountedRef.current && epochRef.current === expectedEpoch) {
        setErrorMessage(
          err instanceof Error ? err.message : "Unable to resume run."
        );
      }
    } finally {
      if (mountedRef.current && epochRef.current === expectedEpoch) {
        setPendingControlAction(null);
      }
    }
  }, [clearScheduledAdvance, commitRunToState, pendingControlAction, scheduleNextAdvance, selectedRun]);

  const stopRun = useCallback(async () => {
    if (!selectedRun || pendingControlAction) {
      return;
    }
    const targetRunId = selectedRun.id;
    const expectedEpoch = epochRef.current;

    stopRequestedRef.current = true;
    pauseRequestedRef.current = true;
    clearScheduledAdvance();
    setIsAutoLoopActive(false);
    setPendingControlAction("stop");
    setErrorMessage(null);

    try {
      const updated = await stopRunRequest(targetRunId);
      if (!mountedRef.current || epochRef.current !== expectedEpoch) {
        return;
      }
      commitRunToState(updated);
      setStatusNotice(
        updated.status === "stopped"
          ? "Execution stopped cleanly. Committed steps and artifacts remain preserved."
          : "Stop requested — current active step will halt on commit."
      );
    } catch (err) {
      if (mountedRef.current && epochRef.current === expectedEpoch) {
        setErrorMessage(
          err instanceof Error ? err.message : "Unable to stop execution."
        );
      }
    } finally {
      if (mountedRef.current && epochRef.current === expectedEpoch) {
        setPendingControlAction(null);
      }
    }
  }, [clearScheduledAdvance, commitRunToState, pendingControlAction, selectedRun]);

  const submitInput = useCallback(
    async (answer: string) => {
      if (!selectedRun || pendingControlAction) {
        return false;
      }
      const targetRunId = selectedRun.id;
      const expectedEpoch = epochRef.current;

      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      transientRetriesRef.current = 0;

      setPendingControlAction("input");
      setErrorMessage(null);
      setStatusNotice("Submitting clarification response...");

      try {
        const updated = await submitRunInputRequest(targetRunId, answer);
        if (!mountedRef.current || epochRef.current !== expectedEpoch) {
          return false;
        }
        commitRunToState(updated);
        if (isRunAdvanceableStatus(updated.status)) {
          setStatusNotice(null);
          scheduleNextAdvance(targetRunId, 200, expectedEpoch);
        }
        return true;
      } catch (err) {
        if (mountedRef.current && epochRef.current === expectedEpoch) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Failed to submit clarification response."
          );
        }
        return false;
      } finally {
        if (mountedRef.current && epochRef.current === expectedEpoch) {
          setPendingControlAction(null);
        }
      }
    },
    [commitRunToState, pendingControlAction, scheduleNextAdvance, selectedRun]
  );

  const submitApprovalDecision = useCallback(
    async (
      approvalId: string,
      decision: "approved" | "rejected",
      reason?: string
    ) => {
      if (!selectedRun || pendingControlAction) {
        return null;
      }
      const targetRunId = selectedRun.id;
      const expectedEpoch = epochRef.current;

      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      transientRetriesRef.current = 0;
      clearScheduledAdvance();
      setIsAutoLoopActive(false);

      setPendingControlAction("approval");
      setErrorMessage(null);
      setStatusNotice(
        decision === "approved"
          ? "Recording approval and executing protected action..."
          : "Recording rejection and preserving target artifact..."
      );

      try {
        const res = await submitApprovalDecisionRequest({
          runId: targetRunId,
          approvalId,
          decision,
          reason,
        });
        if (!mountedRef.current || epochRef.current !== expectedEpoch) {
          return null;
        }
        commitRunToState(res.run);
        setStatusNotice(res.message);

        if (
          res.shouldContinueRun &&
          isRunAdvanceableStatus(res.run.status) &&
          !isRunTerminalStatus(res.run.status)
        ) {
          scheduleNextAdvance(targetRunId, 250, expectedEpoch);
        }
        return res;
      } catch (err) {
        if (mountedRef.current && epochRef.current === expectedEpoch) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : "Failed to submit approval decision."
          );
          // Refresh authoritative state in case another tab already acted on this approval.
          void fetchRunDetail(targetRunId)
            .then((latest) => {
              if (mountedRef.current && epochRef.current === expectedEpoch) {
                commitRunToState(latest);
              }
            })
            .catch(() => {});
        }
        return null;
      } finally {
        if (mountedRef.current && epochRef.current === expectedEpoch) {
          setPendingControlAction(null);
        }
      }
    },
    [
      clearScheduledAdvance,
      commitRunToState,
      pendingControlAction,
      scheduleNextAdvance,
      selectedRun,
    ]
  );

  const refreshSelectedRun = useCallback(async () => {
    if (!selectedRun) return;
    const targetRunId = selectedRun.id;
    const expectedEpoch = epochRef.current;
    try {
      const latest = await fetchRunDetail(targetRunId);
      if (mountedRef.current && epochRef.current === expectedEpoch) {
        commitRunToState(latest);
      }
    } catch {
      // Keep UI undisturbed if manual refresh fails transiently
    }
  }, [commitRunToState, selectedRun]);

  return {
    runs,
    selectedRun,
    events,
    isStarting,
    isLoadingRun,
    isAdvancing,
    isAutoLoopActive,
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
  };
}
