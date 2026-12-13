import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { PendingRunEvent } from "@/core/telemetry/events";
import {
  buildArtifactVerifiedEvent,
  buildClaimVerificationEvent,
  buildCriterionEvaluationEvent,
  buildSourceVerifiedEvent,
  buildVerificationOutcomeEvent,
  buildVerificationStartedEvent,
} from "@/core/telemetry/verification-events";
import { verifyGeneratedArtifact } from "@/core/verification/artifact-verifier";
import { verifyClaimsAgainstLedger } from "@/core/verification/claim-verifier";
import { evaluateSuccessCriteria } from "@/core/verification/criteria-evaluator";
import { buildEvidenceLedger } from "@/core/verification/evidence-ledger";
import {
  evaluateGenericObjectiveDeliverable,
  type ExtractedArtifactContent,
  type GenericObjectiveEvaluationResult,
} from "@/core/verification/objective-verifier";
import type {
  ArtifactVerificationResult,
  StructuredClaim,
  VerificationIssue,
  VerificationReport,
  VerificationStatus,
} from "@/core/verification/schemas";
import { verifySourcesFromLedger } from "@/core/verification/source-verifier";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type { RunStepRecord } from "@/types/run";

export interface VerificationEngineInput {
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
  userRequest?: string;
  proposedSummary?: string;
}

export interface VerificationEngineOutput {
  report: VerificationReport;
  events: PendingRunEvent[];
  genericObjective?: GenericObjectiveEvaluationResult | null;
}

export class VerificationEngine {
  async verifyRunState(
    input: VerificationEngineInput
  ): Promise<VerificationEngineOutput> {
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
      userRequest,
      proposedSummary,
    } = input;

    const events: PendingRunEvent[] = [
      buildVerificationStartedEvent({
        sourceCount: evidence.length,
        claimCount: claims.length,
        artifactCount: artifacts.filter((a) => a.status === "ready").length,
        criterionCount: 3 + definition.successCriteria.length,
      }),
    ];

    const ledger = buildEvidenceLedger(evidence, runId);
    const sourceResults = verifySourcesFromLedger(ledger, runId);
    for (const s of sourceResults) {
      if (s.category === "discovery_snippet" || s.category === "retrieved_source") {
        events.push(
          buildSourceVerifiedEvent({
            evidenceId: s.evidenceId,
            sourceUrl: s.sourceUrl,
            status: s.status,
            officialStatus: s.officialStatus,
            truncated: s.truncated,
          })
        );
      }
    }

    const readyArtifacts = artifacts.filter(
      (a) => a.status === "ready" && a.owner_id === ownerId && a.run_id === runId
    );
    const artifactResults: ArtifactVerificationResult[] = [];
    const extractedContents: ExtractedArtifactContent[] = [];
    for (const art of readyArtifacts) {
      const checked = await verifyGeneratedArtifact({
        artifact: art,
        ownerId,
        runId,
        expectedFormat: definition.outputFormat.type,
        artifactStorage,
        requiredSheetName: expectedSheetName,
        requiredColumns,
        minDataRows,
        onContentExtracted: (content) => extractedContents.push(content),
      });
      artifactResults.push(checked);
      events.push(
        buildArtifactVerifiedEvent({
          artifactId: checked.artifactId,
          filename: checked.filename,
          format: checked.fileFormat,
          status: checked.status,
          details:
            checked.issues.length > 0
              ? checked.issues.join("; ")
              : `Structural & formula-safety checks passed.`,
        })
      );
    }

    const isGenericRun = definition.templateId !== "scholarship-discovery";
    const genericObjective = isGenericRun
      ? evaluateGenericObjectiveDeliverable({
          definition,
          userRequest,
          ledger,
          artifactResults,
          extractedContents,
          claimResults: [],
          proposedSummary,
        })
      : null;

    const shouldAuditDerivedClaims =
      claims.length === 0 &&
      genericObjective !== null &&
      genericObjective.derivedClaims.length > 0 &&
      (genericObjective.requirements.requireRetrievedSources ||
        genericObjective.requirements.minRequiredResults !== null ||
        genericObjective.derivedClaims.some((c) => Boolean(c.sourceUrl)));

    const effectiveClaims: StructuredClaim[] = shouldAuditDerivedClaims
      ? genericObjective!.derivedClaims
      : [...claims];

    const claimResults = verifyClaimsAgainstLedger({
      claims: effectiveClaims,
      ledger,
      authorizedRunId: runId,
    });
    for (const c of claimResults) {
      events.push(
        buildClaimVerificationEvent({
          claimId: c.claimId,
          subject: c.subject,
          status: c.status,
          evidenceId: c.evidenceId ?? undefined,
          sourceUrl: c.sourceUrl,
          reason: c.reasons.join(" "),
        })
      );
    }

    const criteria = evaluateSuccessCriteria({
      definition,
      taskState,
      steps,
      sources: sourceResults,
      claims: claimResults,
      artifacts: artifactResults,
      expectedSheetName,
      requiredColumns,
      minDataRows,
      genericObjective,
    });

    for (const cr of criteria.filter((c) => c.required || c.status === "verified")) {
      events.push(
        buildCriterionEvaluationEvent({
          criterionId: cr.criterionId,
          description: cr.description,
          required: cr.required,
          status: cr.status,
          reason: cr.reason,
        })
      );
    }

    const issues: VerificationIssue[] = [];
    for (const art of artifactResults) {
      for (const issueMsg of art.issues) {
        issues.push({
          severity: "error",
          code: "ARTIFACT_VERIFICATION_FAILED",
          message: issueMsg,
          targetId: art.artifactId,
        });
      }
    }
    for (const cr of criteria.filter((c) => c.required && c.status !== "verified")) {
      issues.push({
        severity: "error",
        code: "REQUIRED_CRITERION_UNMET",
        message: cr.reason,
        targetId: cr.criterionId,
      });
    }
    if (genericObjective) {
      for (const objIssue of genericObjective.issues) {
        if (!issues.some((existing) => existing.code === objIssue.code && existing.message === objIssue.message)) {
          issues.push(objIssue);
        }
      }
    }
    for (const cl of claimResults.filter(
      (c) => c.status === "unverified" || c.status === "contradicted"
    )) {
      issues.push({
        severity: cl.status === "contradicted" ? "error" : "warning",
        code: cl.status === "contradicted" ? "CLAIM_CONTRADICTED" : "CLAIM_UNSUPPORTED",
        message: cl.reasons.join(" "),
        targetId: cl.claimId,
      });
    }

    const requiredCriteria = criteria.filter((c) => c.required);
    const criteriaSatisfied = requiredCriteria.filter((c) => c.status === "verified").length;
    const criteriaFailed = requiredCriteria.filter((c) => c.status !== "verified").length;
    const unverifiedCriteria = criteria.filter((c) => c.status !== "verified").length;
    const unsupportedClaims = claimResults.filter(
      (c) => c.status === "unverified" || c.status === "contradicted" || c.status === "requires_review"
    ).length;
    const contradictedClaims = claimResults.filter((c) => c.status === "contradicted").length;

    let status: VerificationStatus = "verified";
    if (contradictedClaims > 0) {
      status = "contradicted";
    } else if (criteriaFailed > 0 || unsupportedClaims > 0) {
      status = artifactResults.some((a) => a.structuralValid)
        ? "partially_verified"
        : "unverified";
    } else if (
      sourceResults.some((s) => s.truncated && s.category === "retrieved_source") ||
      criteria.some((c) => !c.required && c.status === "requires_review")
    ) {
      status = "partially_verified";
    }

    const report: VerificationReport = {
      status,
      criteria,
      claims: claimResults,
      sources: sourceResults,
      artifacts: artifactResults,
      issues,
      counts: {
        requiredCriteriaEvaluated: requiredCriteria.length,
        criteriaSatisfied,
        criteriaFailed,
        unverifiedCriteria,
        claimsChecked: claimResults.length,
        unsupportedClaims,
        sourcesRetrieved: sourceResults.filter((s) => s.category === "retrieved_source").length,
        artifactsValidated: artifactResults.filter((a) => a.structuralValid).length,
      },
      checkedAt: new Date().toISOString(),
    };

    events.push(
      buildVerificationOutcomeEvent({
        status: report.status,
        criteriaSatisfied,
        criteriaFailed,
        unsupportedClaims,
        artifactsValidated: report.counts.artifactsValidated,
        summary: `Verification ${report.status}: ${criteriaSatisfied}/${requiredCriteria.length} required criteria passed, ${report.counts.artifactsValidated} artifact(s) validated, ${unsupportedClaims} unsupported claim(s).`,
      })
    );

    return { report, events, genericObjective };
  }
}
