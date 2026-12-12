import { sanitizeToolErrorMessage } from "@/tools/errors";

export const RUN_EVENT_TYPES = [
  "run_created",
  "analysis_started",
  "plan_created",
  "model_requested",
  "model_responded",
  "tool_started",
  "tool_completed",
  "tool_failed",
  "evidence_recorded",
  "checkpoint_saved",
  "input_requested",
  "input_received",
  "approval_required",
  "budget_exceeded",
  "cancellation_requested",
  "run_paused",
  "run_stopped",
  "completion_rejected",
  "run_completed",
  "run_partially_completed",
  "run_failed",
  // Checkpoint 06 Dynamic Harness Adaptation & Intelligence Events
  "harness_compiled",
  "harness_reconfigured",
  "context_optimized",
  "context_budget_warning",
  "skill_activated",
  "skill_deactivated",
  "toolset_changed",
  "repeated_action_blocked",
  "loop_detected",
  "progress_stalled",
  "replan_requested",
  "plan_revised",
  "adaptation_applied",
  "adaptation_failed",
] as const;

export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

export interface PendingRunEvent {
  event_type: RunEventType;
  message: string;
  metadata: Record<string, unknown>;
}

function sanitizeEventValue(value: unknown): unknown {
  if (typeof value === "string") {
    return sanitizeToolErrorMessage(value);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeEventValue(item));
  }
  if (typeof value === "object" && value !== null) {
    const output: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (/api[_-]?key|secret|token|authorization|password/i.test(key)) {
        continue;
      }
      output[key] = sanitizeEventValue(val);
    }
    return output;
  }
  return value;
}

export function buildRunEvent(
  eventType: RunEventType,
  message: string,
  metadata: Record<string, unknown> = {}
): PendingRunEvent {
  return {
    event_type: eventType,
    message: sanitizeToolErrorMessage(message),
    metadata: sanitizeEventValue(metadata) as Record<string, unknown>,
  };
}
