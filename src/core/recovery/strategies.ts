import type { FailureCategory } from "@/core/recovery/classifier";

export type RecoveryStrategy =
  | "retry_transient"
  | "wait_provider_backoff"
  | "correct_arguments"
  | "select_alternate_source"
  | "expand_context"
  | "compact_context"
  | "replan_remaining_steps"
  | "compact_completion_request"
  | "restore_committed_state"
  | "reuse_existing_artifact"
  | "request_user_input"
  | "pause_safely"
  | "return_partial_result"
  | "stop_with_failure";

export interface RecoveryDecision {
  category: FailureCategory;
  strategy: RecoveryStrategy;
  reason: string;
  shouldContinue: boolean;
  targetTerminalStatus?: "paused" | "partially_completed" | "failed" | "awaiting_approval";
}

export function selectRecoveryStrategy(params: {
  category: FailureCategory;
  hasRemainingBudget: boolean;
  hasUsefulCommittedWork: boolean;
  hasExistingArtifact?: boolean;
  priorRecoveryAttempts: number;
  maxRecoveryAttempts: number;
  isDestructiveAction?: boolean;
}): RecoveryDecision {
  const {
    category,
    hasRemainingBudget,
    hasUsefulCommittedWork,
    hasExistingArtifact = false,
    priorRecoveryAttempts,
    maxRecoveryAttempts,
    isDestructiveAction = false,
  } = params;

  if (isDestructiveAction) {
    return {
      category,
      strategy: "stop_with_failure",
      reason:
        "Interrupted or failed destructive operation cannot be replayed automatically and requires explicit user review.",
      shouldContinue: false,
      targetTerminalStatus: "awaiting_approval",
    };
  }

  if (priorRecoveryAttempts >= maxRecoveryAttempts) {
    return {
      category,
      strategy: hasUsefulCommittedWork ? "return_partial_result" : "stop_with_failure",
      reason: `Recovery operation limit reached (${priorRecoveryAttempts}/${maxRecoveryAttempts}).`,
      shouldContinue: false,
      targetTerminalStatus: hasUsefulCommittedWork ? "partially_completed" : "failed",
    };
  }

  if (category === "ARTIFACT_RECONCILIATION_REQUIRED" && hasExistingArtifact) {
    return {
      category,
      strategy: "reuse_existing_artifact",
      reason: "Reconciled and reused verified existing artifact via stable invocation identity.",
      shouldContinue: hasRemainingBudget,
    };
  }

  if (category === "QUOTA_EXCEEDED" || category === "BUDGET_EXHAUSTED") {
    return {
      category,
      strategy:
        category === "QUOTA_EXCEEDED"
          ? "pause_safely"
          : hasUsefulCommittedWork
            ? "return_partial_result"
            : "stop_with_failure",
      reason:
        category === "QUOTA_EXCEEDED"
          ? "Shared API quota exhausted; pausing safely to preserve committed progress."
          : "Execution resource budget exhausted.",
      shouldContinue: false,
      targetTerminalStatus:
        category === "QUOTA_EXCEEDED"
          ? "paused"
          : hasUsefulCommittedWork
            ? "partially_completed"
            : "failed",
    };
  }

  if (category === "PERMISSION_DENIED" || category === "CONTEXT_OVERFLOW") {
    return {
      category,
      strategy: hasUsefulCommittedWork ? "return_partial_result" : "stop_with_failure",
      reason:
        category === "PERMISSION_DENIED"
          ? "Unauthorized action cannot be recovered by overriding permission boundaries."
          : "Protected instructions/objective exceed supported hard context ceiling.",
      shouldContinue: false,
      targetTerminalStatus: hasUsefulCommittedWork ? "partially_completed" : "failed",
    };
  }

  if (!hasRemainingBudget) {
    return {
      category,
      strategy: hasUsefulCommittedWork ? "return_partial_result" : "stop_with_failure",
      reason: "Remaining resource budget insufficient for further recovery.",
      shouldContinue: false,
      targetTerminalStatus: hasUsefulCommittedWork ? "partially_completed" : "failed",
    };
  }

  switch (category) {
    case "RATE_LIMITED":
      return {
        category,
        strategy: "wait_provider_backoff",
        reason: "Temporary rate limit encountered; pause or resume cleanly after backoff.",
        shouldContinue: false,
        targetTerminalStatus: "paused",
      };
    case "TRANSIENT_PROVIDER_FAILURE":
      return {
        category,
        strategy: "retry_transient",
        reason: "Transient provider error may be retried within remaining budget.",
        shouldContinue: true,
      };
    case "OUTPUT_TRUNCATED":
      return {
        category,
        strategy: "compact_completion_request",
        reason:
          "Model output stopped at the provider token limit; one bounded compact synthesis may recover a deterministic deliverable.",
        shouldContinue: true,
      };
    case "INVALID_MODEL_OUTPUT":
      return {
        category,
        strategy: hasUsefulCommittedWork ? "return_partial_result" : "stop_with_failure",
        reason: "Malformed model output cannot be repaired without a valid structured response.",
        shouldContinue: false,
        targetTerminalStatus: hasUsefulCommittedWork ? "partially_completed" : "failed",
      };
    case "INVALID_TOOL_ARGUMENTS":
      return {
        category,
        strategy: "correct_arguments",
        reason: "Invalid tool arguments require schema-constrained correction.",
        shouldContinue: true,
      };
    case "SOURCE_UNAVAILABLE":
      return {
        category,
        strategy: "select_alternate_source",
        reason: "Target webpage/source unavailable; advance to alternate discovered source.",
        shouldContinue: true,
      };
    case "REPEATED_ACTION":
    case "TOOL_UNAVAILABLE":
      return {
        category,
        strategy: "replan_remaining_steps",
        reason: "Blocked/unavailable action requires bounded replanning over remaining steps.",
        shouldContinue: true,
      };
    case "EXECUTION_INTERRUPTED":
    case "LEASE_EXPIRED":
      return {
        category,
        strategy: "restore_committed_state",
        reason: "Restoring latest valid checkpoint state after interrupted execution.",
        shouldContinue: true,
      };
    default:
      return {
        category,
        strategy: hasUsefulCommittedWork ? "return_partial_result" : "stop_with_failure",
        reason: "Non-recoverable execution failure.",
        shouldContinue: false,
        targetTerminalStatus: hasUsefulCommittedWork ? "partially_completed" : "failed",
      };
  }
}
