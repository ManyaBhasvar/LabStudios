"use client";

import { useEffect, useRef, useState } from "react";
import { animate, createScope } from "animejs";
import { ArrowDown, Loader2 } from "lucide-react";
import { TimelineEventRow } from "@/components/workspace/timeline-event";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { WorkspaceEventDto } from "@/lib/runs/schemas";

export function ExecutionTimeline({
  runId,
  events,
  isAdvancing,
  isPollingError,
}: {
  runId: string;
  events: readonly WorkspaceEventDto[];
  isAdvancing: boolean;
  isPollingError: boolean;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const seenRunRef = useRef<string | null>(null);
  const seenSequencesRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (seenRunRef.current !== runId) {
      seenRunRef.current = runId;
      seenSequencesRef.current = new Set(events.map((e) => e.sequence));
      if (isNearBottomRef.current && events.length > 0) {
        container.scrollTop = container.scrollHeight;
      }
      return;
    }

    const newlyArrivedElements: Element[] = [];
    for (const evt of events) {
      if (!seenSequencesRef.current.has(evt.sequence)) {
        seenSequencesRef.current.add(evt.sequence);
        const el = container.querySelector(`[data-seq="${evt.sequence}"]`);
        if (el) {
          newlyArrivedElements.push(el);
        }
      }
    }

    if (newlyArrivedElements.length > 0) {
      const scope = createScope({
        root: container,
        mediaQueries: {
          reducedMotion: "(prefers-reduced-motion: reduce)",
        },
      }).add((self) => {
        if (self?.matches.reducedMotion) return;
        animate(newlyArrivedElements, {
          opacity: [0.55, 1],
          y: [6, 0],
          duration: 180,
          ease: "out(2)",
        });
      });

      if (isNearBottomRef.current) {
        const prefersReduced = window.matchMedia(
          "(prefers-reduced-motion: reduce)"
        ).matches;
        container.scrollTo({
          top: container.scrollHeight,
          behavior: prefersReduced ? "auto" : "smooth",
        });
      }

      return () => scope.revert();
    } else if (isNearBottomRef.current && events.length > 0) {
      container.scrollTop = container.scrollHeight;
    }
  }, [runId, events, isAdvancing]);

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom <= 72;
    isNearBottomRef.current = near;
    setShowJumpToLatest(!near && events.length > 4);
  }

  function scrollToLatest() {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: prefersReduced ? "auto" : "smooth",
    });
  }

  return (
    <section
      aria-label="Live execution timeline"
      className="relative flex flex-col rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Execution Timeline
          </h2>
          <Badge variant="secondary" className="font-mono text-xs tabular-nums">
            {events.length} {events.length === 1 ? "event" : "events"}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          {isPollingError ? (
            <Badge
              variant="outline"
              className="border-warning/35 bg-warning/10 text-warning"
            >
              Event polling retrying
            </Badge>
          ) : null}
          {showJumpToLatest ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={scrollToLatest}
            >
              <ArrowDown data-icon="inline-start" aria-hidden="true" />
              <span>Jump to latest</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        tabIndex={0}
        aria-label="Committed execution events list"
        className="max-h-[460px] overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {events.length === 0 ? (
          <div className="p-4 text-xs text-muted-foreground">
            No committed execution events recorded yet.
          </div>
        ) : (
          <ol className="divide-y divide-border">
            {events.map((evt) => (
              <TimelineEventRow
                key={`${evt.runId}-${evt.sequence}`}
                event={evt}
              />
            ))}
          </ol>
        )}

        {isAdvancing ? (
          <div className="flex items-center gap-2 border-t border-border bg-muted/25 px-4 py-3 text-xs text-muted-foreground">
            <Loader2
              className="size-3.5 shrink-0 animate-spin text-primary-text"
              aria-hidden="true"
            />
            <span>
              Client waiting for next committed advance from CoreAgentOrchestrator...
            </span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
