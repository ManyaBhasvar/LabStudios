import type { ExecutionStage } from "@/core/harness/types";
import type { RunStatus } from "@/types/run";

export const TERMINAL_RUN_STATUSES = new Set<RunStatus>([
  "completed",
  "partially_completed",
  "stopped",
  "failed",
]);

export const ADVANCEABLE_RUN_STATUSES = new Set<RunStatus>([
  "pending",
  "running",
  "paused",
  "awaiting_input",
]);

const VALID_TRANSITIONS: Record<RunStatus, ReadonlySet<RunStatus>> = {
  pending: new Set(["running", "paused", "stopped", "failed"]),
  running: new Set([
    "running",
    "paused",
    "awaiting_input",
    "awaiting_approval",
    "completed",
    "partially_completed",
    "stopped",
    "failed",
  ]),
  paused: new Set(["running", "stopped", "failed"]),
  awaiting_input: new Set(["running", "paused", "stopped", "failed"]),
  awaiting_approval: new Set(["running", "paused", "stopped", "failed"]),
  completed: new Set(),
  partially_completed: new Set(),
  stopped: new Set(),
  failed: new Set(),
};

export function isTerminalRunStatus(status: RunStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

export function isValidRunTransition(from: RunStatus, to: RunStatus): boolean {
  return VALID_TRANSITIONS[from].has(to);
}

export function assertValidRunTransition(from: RunStatus, to: RunStatus): void {
  if (!isValidRunTransition(from, to)) {
    throw new Error(
      `Invalid run state transition from "${from}" to "${to}".`
    );
  }
}

export const EXECUTION_STAGES: readonly ExecutionStage[] = [
  "understanding",
  "planning",
  "executing",
  "evaluating",
  "finalizing",
];

export function isExecutionStage(value: string): value is ExecutionStage {
  return (EXECUTION_STAGES as readonly string[]).includes(value);
}
