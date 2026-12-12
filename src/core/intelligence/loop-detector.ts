import { computeActionFingerprint } from "@/core/intelligence/action-fingerprint";
import type { BlockedActionEntry, RunTaskState } from "@/core/harness/types";
import type { RunStepRecord } from "@/types/run";

export interface LoopDetectionVerdict {
  isLoop: boolean;
  kind?:
    | "repeated_failed_action"
    | "duplicate_no_progress"
    | "repeated_completion_rejection";
  reason?: string;
  fingerprint: string;
  occurrences: number;
}

export class LoopDetector {
  evaluateProposedToolCall(params: {
    toolName: string;
    argumentsObj: Record<string, unknown>;
    currentStateDigest: string;
    taskState: RunTaskState;
    committedSteps: readonly RunStepRecord[];
    maxSameActionFailures?: number;
  }): LoopDetectionVerdict {
    const {
      toolName,
      argumentsObj,
      currentStateDigest,
      taskState,
      committedSteps,
      maxSameActionFailures = 2,
    } = params;

    const fingerprint = computeActionFingerprint(toolName, argumentsObj);

    // 1. Check explicitly blocked action fingerprints under unchanged state
    const existingBlock = (taskState.blockedActions ?? []).find(
      (b) => b.fingerprint === fingerprint && b.stateDigest === currentStateDigest
    );
    if (existingBlock) {
      return {
        isLoop: true,
        kind: "repeated_failed_action",
        reason: existingBlock.reason,
        fingerprint,
        occurrences: existingBlock.failureCount,
      };
    }

    // 2. Check persisted run_steps history for repeated failures with the same fingerprint
    const matchingSteps = committedSteps.filter(
      (s) => s.action_fingerprint === fingerprint
    );
    const failedCount = matchingSteps.filter((s) => s.status === "failed").length;

    // Count recent user inputs since last failure to determine if new user info legitimately authorizes retry
    const latestObservation = taskState.observations.filter(
      (o) => o.actionName === toolName
    );
    const lastObsStepSeq =
      latestObservation[latestObservation.length - 1]?.stepSequence ?? 0;
    const latestStepSeq =
      committedSteps[committedSteps.length - 1]?.step_sequence ?? 0;

    // If the action already failed >= maxSameActionFailures times and no state change occurred
    const stateChangedAfterPriorBlock =
      (taskState.blockedActions ?? []).some(
        (b) =>
          b.fingerprint === fingerprint && b.stateDigest !== currentStateDigest
      );

    if (
      failedCount >= maxSameActionFailures &&
      !stateChangedAfterPriorBlock
    ) {
      return {
        isLoop: true,
        kind: "repeated_failed_action",
        reason: `Blocked "${toolName}" after ${failedCount} failed attempts with unchanged arguments and state.`,
        fingerprint,
        occurrences: failedCount,
      };
    }

    // 3. Detect repeated successful calls to the exact same action after consecutive no-progress steps
    const completedMatchingCount = matchingSteps.filter(
      (s) => s.status === "completed"
    ).length;
    if (
      completedMatchingCount >= 2 &&
      (taskState.consecutiveNoProgressSteps ?? 0) >= 2 &&
      lastObsStepSeq <= latestStepSeq
    ) {
      return {
        isLoop: true,
        kind: "duplicate_no_progress",
        reason: `Blocked repeated "${toolName}" call after ${completedMatchingCount} identical runs with no new evidence or deliverable.`,
        fingerprint,
        occurrences: completedMatchingCount,
      };
    }

    return {
      isLoop: false,
      fingerprint,
      occurrences: matchingSteps.length,
    };
  }

  evaluateCompletionLoop(params: {
    taskState: RunTaskState;
    maxConsecutiveRejections?: number;
  }): LoopDetectionVerdict {
    const rejections = params.taskState.consecutiveCompletionRejections ?? 0;
    const threshold = params.maxConsecutiveRejections ?? 2;
    if (rejections >= threshold) {
      return {
        isLoop: true,
        kind: "repeated_completion_rejection",
        reason: `Detected ${rejections} consecutive unsupported finish proposals without resolving missing requirements.`,
        fingerprint: "finish:repeated_rejection",
        occurrences: rejections,
      };
    }
    return {
      isLoop: false,
      fingerprint: "finish",
      occurrences: rejections,
    };
  }

  recordBlockedAction(params: {
    existing: readonly BlockedActionEntry[] | undefined;
    fingerprint: string;
    actionName: string;
    stateDigest: string;
    failureCount: number;
    reason: string;
  }): BlockedActionEntry[] {
    const list = [...(params.existing ?? [])].filter(
      (entry) =>
        !(
          entry.fingerprint === params.fingerprint &&
          entry.stateDigest === params.stateDigest
        )
    );
    list.push({
      fingerprint: params.fingerprint,
      actionName: params.actionName,
      stateDigest: params.stateDigest,
      failureCount: params.failureCount,
      reason: params.reason,
      blockedAt: new Date().toISOString(),
    });
    return list.slice(-20);
  }
}
