import { buildRunEvent, type PendingRunEvent } from "@/core/telemetry/events";
import type { VerificationStatus } from "@/core/verification/schemas";

export function buildVerificationStartedEvent(params: {
  sourceCount: number;
  claimCount: number;
  artifactCount: number;
  criterionCount: number;
}): PendingRunEvent {
  return buildRunEvent(
    "verification_started",
    `Starting deterministic verification across ${params.sourceCount} source(s), ${params.claimCount} claim(s), ${params.artifactCount} artifact(s), and ${params.criterionCount} criteria.`,
    params
  );
}

export function buildSourceVerifiedEvent(params: {
  evidenceId: string;
  sourceUrl: string | null;
  status: VerificationStatus;
  officialStatus: string;
  truncated: boolean;
}): PendingRunEvent {
  return buildRunEvent(
    "source_verified",
    `Source check ${params.status} for ${params.sourceUrl ?? params.evidenceId} (official=${params.officialStatus}, truncated=${String(params.truncated)}).`,
    params
  );
}

export function buildClaimVerificationEvent(params: {
  claimId: string;
  subject: string;
  status: VerificationStatus;
  evidenceId?: string;
  sourceUrl?: string | null;
  reason: string;
}): PendingRunEvent {
  const eventType =
    params.status === "verified"
      ? "claim_verified"
      : params.status === "contradicted"
        ? "claim_contradicted"
        : "claim_unverified";
  return buildRunEvent(
    eventType,
    `Claim "${params.claimId}" (${params.subject}) classified as ${params.status}: ${params.reason}`,
    params
  );
}

export function buildCriterionEvaluationEvent(params: {
  criterionId: string;
  description: string;
  required: boolean;
  status: VerificationStatus;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent(
    params.status === "verified" ? "criterion_passed" : "criterion_failed",
    `Criterion "${params.criterionId}" (${params.required ? "required" : "optional"}) -> ${params.status}: ${params.reason}`,
    params
  );
}

export function buildArtifactVerifiedEvent(params: {
  artifactId: string;
  filename: string;
  format: string;
  status: VerificationStatus;
  details: string;
}): PendingRunEvent {
  return buildRunEvent(
    "artifact_verified",
    `Artifact "${params.filename}" (${params.format}) verification -> ${params.status}: ${params.details}`,
    params
  );
}

export function buildVerificationOutcomeEvent(params: {
  status: VerificationStatus;
  criteriaSatisfied: number;
  criteriaFailed: number;
  unsupportedClaims: number;
  artifactsValidated: number;
  summary: string;
}): PendingRunEvent {
  const passed = params.status === "verified" || params.status === "partially_verified";
  return buildRunEvent(
    passed && params.criteriaFailed === 0 && params.unsupportedClaims === 0
      ? "verification_completed"
      : "verification_failed",
    params.summary,
    params
  );
}
