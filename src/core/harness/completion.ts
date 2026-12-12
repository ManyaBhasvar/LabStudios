import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { ArtifactRecord } from "@/types/artifact";
import type { RunStepRecord } from "@/types/run";

export interface CompletionCheckResult {
  passed: boolean;
  reasons: string[];
  verifiedCriteria: string[];
  unverifiedCriteria: string[];
}

export function evaluateBasicCompletion(params: {
  definition: AgentDefinition;
  taskState: RunTaskState;
  artifacts: ArtifactRecord[];
  steps: RunStepRecord[];
}): CompletionCheckResult {
  const { definition, taskState, artifacts, steps } = params;
  const reasons: string[] = [];
  const verifiedCriteria: string[] = [];
  const unverifiedCriteria: string[] = [];

  if (taskState.pendingQuestion) {
    reasons.push("Run still has an unanswered user question.");
  }

  if (taskState.pendingApproval) {
    reasons.push("Run still has a pending approval requirement.");
  }

  const expectedFormat = definition.outputFormat.type;
  const readyArtifacts = artifacts.filter((a) => a.status === "ready");

  if (expectedFormat === "spreadsheet") {
    const hasSpreadsheet = readyArtifacts.some(
      (a) =>
        a.file_format === "xlsx" &&
        a.file_size > 0 &&
        a.owner_id === definition.ownerId
    );
    if (!hasSpreadsheet) {
      reasons.push(
        "Required spreadsheet (.xlsx) artifact has not been generated yet. Call generate_spreadsheet before finishing."
      );
    } else {
      verifiedCriteria.push("Ready spreadsheet (.xlsx) artifact verified in private storage.");
    }
  } else if (expectedFormat === "markdown") {
    const hasReport = readyArtifacts.some(
      (a) =>
        a.file_format === "md" &&
        a.file_size > 0 &&
        a.owner_id === definition.ownerId
    );
    if (!hasReport) {
      reasons.push(
        "Required Markdown (.md) report artifact has not been generated yet. Call generate_report before finishing."
      );
    } else {
      verifiedCriteria.push("Ready Markdown (.md) artifact verified in private storage.");
    }
  }

  const anySuccessfulStep =
    steps.some((s) => s.status === "completed") ||
    (taskState.observations.some((o) => o.status === "completed") &&
      readyArtifacts.length > 0);
  if (!anySuccessfulStep) {
    reasons.push("At least one successful tool execution step is required before completion.");
  }

  const lastStep = steps[steps.length - 1];
  if (lastStep && lastStep.status === "failed") {
    reasons.push(
      `Latest step (${lastStep.action_name}) failed; resolve or recover before finishing.`
    );
  }

  // Record configured custom success criteria as unverified unless structurally checkable here.
  for (const criterion of definition.successCriteria) {
    unverifiedCriteria.push(criterion);
  }

  return {
    passed: reasons.length === 0,
    reasons,
    verifiedCriteria,
    unverifiedCriteria,
  };
}
