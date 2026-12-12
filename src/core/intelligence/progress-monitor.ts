import { computeEvidenceHash } from "@/core/intelligence/action-fingerprint";
import type { RunTaskState } from "@/core/harness/types";
import type { EvidenceRecord } from "@/types/evidence";

export interface ProgressEvaluation {
  madeProgress: boolean;
  reason: string;
  newEvidenceHashes: string[];
  updatedKnownEvidenceHashes: string[];
  consecutiveNoProgressSteps: number;
}

/**
 * Evaluates whether the latest step outcome produced genuine new execution progress.
 * Does not invent arbitrary task completion percentages.
 */
export function evaluateExecutionProgress(params: {
  actionName: string;
  succeeded: boolean;
  artifactCreated: boolean;
  newEvidenceRows: Array<Pick<EvidenceRecord, "source_url" | "excerpt">>;
  taskState: RunTaskState;
}): ProgressEvaluation {
  const {
    actionName,
    succeeded,
    artifactCreated,
    newEvidenceRows,
    taskState,
  } = params;

  const previousKnown = new Set(taskState.knownEvidenceHashes ?? []);
  const newEvidenceHashes: string[] = [];

  for (const row of newEvidenceRows) {
    const hash = computeEvidenceHash(row);
    if (!previousKnown.has(hash) && !newEvidenceHashes.includes(hash)) {
      newEvidenceHashes.push(hash);
    }
  }

  const updatedKnownEvidenceHashes = Array.from(
    new Set([...previousKnown, ...newEvidenceHashes])
  ).slice(-40);

  const prevNoProgress = taskState.consecutiveNoProgressSteps ?? 0;

  if (!succeeded) {
    return {
      madeProgress: false,
      reason: `Action "${actionName}" failed without advancing verified task state.`,
      newEvidenceHashes,
      updatedKnownEvidenceHashes,
      consecutiveNoProgressSteps: prevNoProgress + 1,
    };
  }

  if (artifactCreated) {
    return {
      madeProgress: true,
      reason: `Generated verified artifact via "${actionName}".`,
      newEvidenceHashes,
      updatedKnownEvidenceHashes,
      consecutiveNoProgressSteps: 0,
    };
  }

  if (newEvidenceHashes.length > 0) {
    return {
      madeProgress: true,
      reason: `Collected ${newEvidenceHashes.length} new source/evidence item(s) via "${actionName}".`,
      newEvidenceHashes,
      updatedKnownEvidenceHashes,
      consecutiveNoProgressSteps: 0,
    };
  }

  // First successful read_knowledge loads user constraints/profile context.
  if (
    actionName === "read_knowledge" &&
    !taskState.observations.some(
      (o) => o.actionName === "read_knowledge" && o.status === "completed"
    )
  ) {
    return {
      madeProgress: true,
      reason: "Loaded authorized agent knowledge context.",
      newEvidenceHashes,
      updatedKnownEvidenceHashes,
      consecutiveNoProgressSteps: 0,
    };
  }

  return {
    madeProgress: false,
    reason: `Action "${actionName}" succeeded but produced no new evidence or deliverable.`,
    newEvidenceHashes,
    updatedKnownEvidenceHashes,
    consecutiveNoProgressSteps: prevNoProgress + 1,
  };
}
