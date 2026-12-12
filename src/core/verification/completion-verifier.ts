import { verifyScholarshipDeliverable } from "@/core/scholarship/verification-adapter";
import { evaluateBasicCompletion } from "@/core/harness/completion";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { PendingRunEvent } from "@/core/telemetry/events";
import { VerificationEngine } from "@/core/verification/engine";
import type {
  CompletionOutcomeStatus,
  StructuredClaim,
  VerificationReport,
} from "@/core/verification/schemas";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type { RunStepRecord } from "@/types/run";

export interface CompletionVerificationResult {
  outcome: CompletionOutcomeStatus;
  passed: boolean;
  reasons: string[];
  report: VerificationReport;
  events: PendingRunEvent[];
  suggestedAdaptationHint?: string;
}

export async function evaluateCompletionWithVerification(params: {
  ownerId: string;
  runId: string;
  definition: AgentDefinition;
  taskState: RunTaskState;
  steps: readonly RunStepRecord[];
  evidence: readonly EvidenceRecord[];
  artifacts: readonly ArtifactRecord[];
  artifactStorage: PrivateArtifactStorageService;
  claims?: readonly StructuredClaim[];
  expectedSheetName?: string;
  requiredColumns?: readonly string[];
  minDataRows?: number;
}): Promise<CompletionVerificationResult> {
  const {
    ownerId,
    runId,
    definition,
    taskState,
    steps,
    evidence,
    artifacts,
    artifactStorage,
    claims = [],
    expectedSheetName,
    requiredColumns,
    minDataRows,
  } = params;

  const basicCheck = evaluateBasicCompletion({
    definition,
    taskState,
    artifacts: [...artifacts],
    steps: [...steps],
  });

  const verifier = new VerificationEngine();
  const { report, events } = await verifier.verifyRunState({
    ownerId,
    runId,
    definition,
    taskState,
    steps,
    evidence,
    artifacts,
    artifactStorage,
    claims,
    expectedSheetName,
    requiredColumns,
    minDataRows,
  });

  if (taskState.pendingQuestion) {
    return {
      outcome: "awaiting_input",
      passed: false,
      reasons: ["Run still has an unanswered user question."],
      report,
      events,
    };
  }

  const blockingReasons = [
    ...basicCheck.reasons,
    ...report.issues.filter((i) => i.severity === "error").map((i) => i.message),
  ];

  let adapterHint: string | undefined;
  if (definition.templateId === "scholarship-discovery") {
    const scholarshipCheck = await verifyScholarshipDeliverable({
      ownerId,
      runId,
      artifacts,
      artifactStorage,
      evidence,
      requirePrimaryWebpageRead: definition.enabledTools.includes("read_webpage"),
    });
    events.push(...scholarshipCheck.events);
    for (const issue of scholarshipCheck.issues) {
      if (issue.severity === "error") {
        blockingReasons.push(issue.message);
      }
    }
    if (scholarshipCheck.suggestedAdaptationHint) {
      adapterHint = scholarshipCheck.suggestedAdaptationHint;
    }
  }

  // Deduplicate blocking reasons while preserving order
  const uniqueReasons = Array.from(new Set(blockingReasons));

  if (uniqueReasons.length === 0 && (report.status === "verified" || report.status === "partially_verified")) {
    return {
      outcome: "completed",
      passed: true,
      reasons: [],
      report,
      events,
    };
  }

  // Provide concrete adaptation hints so the Dynamic Harness can fix recoverable issues
  let suggestedAdaptationHint: string | undefined = adapterHint;
  if (!suggestedAdaptationHint && report.issues.some((i) => i.code === "ARTIFACT_VERIFICATION_FAILED")) {
    suggestedAdaptationHint =
      "Regenerate deliverable artifact ensuring valid file structure and required columns.";
  } else if (
    report.issues.some(
      (i) => i.code === "CLAIM_UNSUPPORTED" || i.code === "CLAIM_CONTRADICTED"
    )
  ) {
    suggestedAdaptationHint =
      "Retrieve authoritative source excerpts via read_webpage or remove unsupported claims before finishing.";
  } else if (
    uniqueReasons.some((r) => r.includes("generate_spreadsheet") || r.includes("generate_report"))
  ) {
    suggestedAdaptationHint =
      "Generate the required deliverable artifact matching the configured outputFormat.";
  }

  return {
    outcome: "continue",
    passed: false,
    reasons: uniqueReasons.length > 0 ? uniqueReasons : ["Verification requirements are not yet satisfied."],
    report,
    events,
    suggestedAdaptationHint,
  };
}
