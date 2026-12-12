"use client";

import { useMemo, useRef, useState, useEffect, useCallback } from "react";
import {
  fetchRunEventsAfter,
  mergeIncrementalEvents,
} from "@/lib/runs/client";
import type { WorkspaceEventDto } from "@/lib/runs/schemas";

export function useRunEvents(params: {
  runId: string | null;
  initialEvents: readonly WorkspaceEventDto[];
  pollingEnabled: boolean;
  pollIntervalMs?: number;
}) {
  const { runId, initialEvents, pollingEnabled, pollIntervalMs = 2500 } =
    params;

  const [polledState, setPolledState] = useState<{
    runId: string | null;
    events: WorkspaceEventDto[];
  }>({ runId: null, events: [] });
  const [isPollingError, setIsPollingError] = useState(false);

  const events = useMemo(() => {
    if (!runId) return [];
    const polledForRun =
      polledState.runId === runId ? polledState.events : [];
    return mergeIncrementalEvents(initialEvents, polledForRun);
  }, [runId, initialEvents, polledState]);

  const lastSeqRef = useRef(0);
  const activeRunIdRef = useRef<string | null>(runId);

  useEffect(() => {
    activeRunIdRef.current = runId;
    lastSeqRef.current =
      events.length > 0 ? events[events.length - 1].sequence : 0;
  }, [runId, events]);

  const syncEvents = useCallback(
    (nextRunId: string | null, nextEvents: readonly WorkspaceEventDto[]) => {
      activeRunIdRef.current = nextRunId;
      if (!nextRunId) {
        lastSeqRef.current = 0;
        setPolledState({ runId: null, events: [] });
        return;
      }
      setPolledState((prev) => {
        const base = prev.runId === nextRunId ? prev.events : [];
        const merged = mergeIncrementalEvents(base, nextEvents);
        lastSeqRef.current =
          merged.length > 0 ? merged[merged.length - 1].sequence : 0;
        return { runId: nextRunId, events: merged };
      });
    },
    []
  );

  useEffect(() => {
    if (!runId || !pollingEnabled) {
      return;
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    async function pollOnce() {
      if (cancelled || activeRunIdRef.current !== runId) {
        return;
      }
      try {
        const incoming = await fetchRunEventsAfter(
          runId!,
          lastSeqRef.current,
          controller.signal
        );
        if (!cancelled && activeRunIdRef.current === runId) {
          setIsPollingError(false);
          if (incoming.length > 0) {
            syncEvents(runId, incoming);
          }
        }
      } catch {
        if (!cancelled && !controller.signal.aborted) {
          setIsPollingError(true);
        }
      }

      if (!cancelled) {
        timer = setTimeout(pollOnce, pollIntervalMs);
      }
    }

    timer = setTimeout(pollOnce, pollIntervalMs);

    return () => {
      cancelled = true;
      controller.abort();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [runId, pollingEnabled, pollIntervalMs, syncEvents]);

  return {
    events,
    isPollingError,
    syncEvents,
  };
}
