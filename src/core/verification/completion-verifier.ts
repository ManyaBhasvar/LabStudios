import { verifyScholarshipDeliverable } from "@/core/scholarship/verification-adapter";
import { evaluateBasicCompletion } from "@/core/harness/completion";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { PendingRunEvent } from "@/core/telemetry/events";
import { buildVerificationOutcomeEvent } from "@/core/telemetry/verification-events";
import type { StudentProfile } from "@/templates/scholarship-discovery/profile-schema";
import { parseSavedStudentProfile } from "@/templates/scholarship-discovery/profile-schema";
import { extractedScholarshipBatchSchema } from "@/core/scholarship/schemas";
import { buildVerifiedScholarshipFindings } from "@/core/scholarship/workbook-builder";
import type { GenericObjectiveEvaluationResult } from "@/core/verification/objective-verifier";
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

/**
 * Neutral scholarship criterion name. The report status/reason carries the
 * result, so a failed criterion never reads as an achieved requirement.
 */
export const SCHOLARSHIP_OBJECTIVE_CRITERION_LABEL =
  "Scholarship objective quantities, verified open deadlines, eligibility analysis, and primary source evidence";

export interface CompletionVerificationResult {
  outcome: CompletionOutcomeStatus;
  passed: boolean;
  reasons: string[];
  report: VerificationReport;
  events: PendingRunEvent[];
  suggestedAdaptationHint?: string;
  genericObjective?: GenericObjectiveEvaluationResult | null;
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
  userRequest?: string;
  proposedSummary?: string;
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
    userRequest,
    proposedSummary,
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
  const { report, events, genericObjective } = await verifier.verifyRunState({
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
    userRequest,
    proposedSummary,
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
    const rawProfile = (
      definition.knowledgeContext as { studentProfile?: Partial<StudentProfile> }
    )?.studentProfile;
    const scholarshipCheck = await verifyScholarshipDeliverable({
      ownerId,
      runId,
      artifacts,
      artifactStorage,
      evidence,
      requirePrimaryWebpageRead: definition.enabledTools.includes("read_webpage"),
      userRequest,
      successCriteria: definition.successCriteria,
      studentProfile: rawProfile,
      verifiedFindings: (() => {
        const profile = parseSavedStudentProfile(rawProfile);
        const generation = [...steps].reverse().find((step) => step.status === "completed" && step.action_name === "generate_spreadsheet");
        const records = extractedScholarshipBatchSchema.safeParse({ scholarships: generation?.input_payload?.scholarshipRecords });
        return profile.success && records.success ? buildVerifiedScholarshipFindings({
          extractedRecords: records.data.scholarships, profile: profile.data, evidence, runId,
        }).rankedFindings : undefined;
      })(),
    });
    events.push(...scholarshipCheck.events);
    const scholarshipErrors = scholarshipCheck.issues.filter(
      (issue) => issue.severity === "error"
    );
    if (scholarshipErrors.length > 0) {
      for (const issue of scholarshipErrors) {
        blockingReasons.push(issue.message);
        if (!report.issues.some((existing) => existing.message === issue.message)) {
          report.issues.push(issue);
        }
      }
      report.criteria.push({
        criterionId: "scholarship_objective_and_evidence",
        // Neutral criterion name: the status field (unverified here) carries the
        // result, so the label must not assert success.
        description: SCHOLARSHIP_OBJECTIVE_CRITERION_LABEL,
        required: true,
        verificationMethod: "deterministic",
        evidenceReferences: [],
        status: "unverified",
        reason: scholarshipErrors.map((i) => i.message).join(" "),
      });
      const requiredCriteria = report.criteria.filter((c) => c.required);
      report.counts.requiredCriteriaEvaluated = requiredCriteria.length;
      report.counts.criteriaSatisfied = requiredCriteria.filter(
        (c) => c.status === "verified"
      ).length;
      report.counts.criteriaFailed = requiredCriteria.filter(
        (c) => c.status !== "verified"
      ).length;
      report.counts.unverifiedCriteria = report.criteria.filter(
        (c) => c.status !== "verified"
      ).length;
      if (report.status !== "contradicted") {
        report.status = report.artifacts.some((a) => a.structuralValid)
          ? "partially_verified"
          : "unverified";
      }
      // Re-emit the authoritative outcome after domain criteria are merged so
      // the terminal assessment can never contradict the persisted report
      // (for example an earlier structural 3/3 followed by a semantic 3/4).
      events.push(
        buildVerificationOutcomeEvent({
          status: report.status,
          criteriaSatisfied: report.counts.criteriaSatisfied,
          criteriaFailed: report.counts.criteriaFailed,
          unsupportedClaims: report.counts.unsupportedClaims,
          artifactsValidated: report.counts.artifactsValidated,
          summary: `Final verification ${report.status}: ${report.counts.criteriaSatisfied}/${report.counts.requiredCriteriaEvaluated} required criteria passed (structural artifact checks passed separately from semantic requirement checks).`,
        })
      );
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
      genericObjective,
    };
  }

  // Provide concrete adaptation hints so the Dynamic Harness can fix recoverable issues
  let suggestedAdaptationHint: string | undefined = adapterHint;
  if (!suggestedAdaptationHint && report.issues.some((i) => i.code === "OBJECTIVE_QUANTITY_UNMET")) {
    suggestedAdaptationHint =
      "Research and retrieve primary source pages for additional distinct qualifying results meeting the objective count, then regenerate the deliverable workbook/report.";
  } else if (!suggestedAdaptationHint && report.issues.some((i) => i.code === "OBJECTIVE_SOURCE_UNVERIFIED")) {
    suggestedAdaptationHint =
      "Use read_webpage on the official provider URLs for every listed result before regenerating the deliverable.";
  } else if (!suggestedAdaptationHint && report.issues.some((i) => i.code === "OBJECTIVE_CONSTRAINT_VIOLATED")) {
    suggestedAdaptationHint =
      "Replace any item violating mandatory objective constraints (e.g., paid instead of free) and verify all required columns.";
  } else if (!suggestedAdaptationHint && report.issues.some((i) => i.code === "SUMMARY_COUNT_MISMATCH")) {
    suggestedAdaptationHint =
      "Ensure completion summary claims match the actual verified entity count in the deliverable.";
  } else if (!suggestedAdaptationHint && report.issues.some((i) => i.code === "ARTIFACT_VERIFICATION_FAILED")) {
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
    genericObjective,
  };
}
