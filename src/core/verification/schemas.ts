import { z } from "zod";

export const VERIFICATION_REPORT_STATUSES = [
  "verified",
  "partially_verified",
  "unverified",
  "contradicted",
  "unknown",
  "requires_review",
] as const;

export const verificationReportStatusSchema = z.enum(
  VERIFICATION_REPORT_STATUSES
);
export type VerificationStatus = z.infer<
  typeof verificationReportStatusSchema
>;

export const EVIDENCE_CATEGORIES = [
  "discovery_snippet",
  "retrieved_source",
  "verified_excerpt",
  "structured_value",
  "model_interpretation",
  "user_input",
] as const;

export const evidenceCategorySchema = z.enum(EVIDENCE_CATEGORIES);
export type EvidenceCategory = z.infer<typeof evidenceCategorySchema>;

export const officialSourceClassificationSchema = z.enum([
  "official_primary",
  "secondary_aggregator",
  "unknown",
]);
export type OfficialSourceClassification = z.infer<
  typeof officialSourceClassificationSchema
>;

export const structuredClaimSchema = z.object({
  claimId: z.string().trim().min(1).max(100),
  subject: z.string().trim().min(1).max(200),
  claimType: z.string().trim().min(1).max(100),
  claimedValue: z.unknown(),
  valueKind: z
    .enum(["text", "date", "number", "url", "enum"])
    .default("text"),
  unitOrCurrency: z.string().trim().max(40).optional(),
  allowedValues: z.array(z.string()).optional(),
  sourceUrl: z.string().trim().max(2048).nullable().default(null),
  evidenceId: z.string().uuid().optional(),
  supportingExcerpt: z.string().max(4000).optional(),
});

export type StructuredClaim = z.input<typeof structuredClaimSchema>;

export interface EvidenceLedgerEntry {
  evidenceId: string;
  runId: string;
  stepId: string | null;
  category: EvidenceCategory;
  sourceUrl: string | null;
  sourceType: "search_result" | "webpage_extract" | "knowledge_context" | "artifact" | "unknown";
  retrievedAt: string;
  excerpt: string;
  fullText: string | null;
  contentHash: string;
  truncated: boolean;
  verificationMethod: string;
  verificationStatus: VerificationStatus;
  claims: string[];
}

export interface SourceVerificationResult {
  evidenceId: string;
  sourceUrl: string | null;
  category: EvidenceCategory;
  officialStatus: OfficialSourceClassification;
  status: VerificationStatus;
  retrievedAt: string;
  truncated: boolean;
  duplicateOfEvidenceId?: string;
  reasons: string[];
}

export interface ClaimVerificationResult {
  claimId: string;
  subject: string;
  claimType: string;
  claimedValue: unknown;
  status: VerificationStatus;
  evidenceId: string | null;
  sourceUrl: string | null;
  excerptMatched: boolean;
  reasons: string[];
}

export interface ArtifactVerificationResult {
  artifactId: string;
  filename: string;
  fileFormat: string;
  status: VerificationStatus;
  ownershipVerified: boolean;
  storageAvailable: boolean;
  structuralValid: boolean;
  formulaInjectionSafe: boolean;
  sheetNames: string[];
  columnsFound: string[];
  rowCount: number | null;
  issues: string[];
}

export interface CriterionEvaluationResult {
  criterionId: string;
  description: string;
  required: boolean;
  verificationMethod: "deterministic" | "structural" | "natural_language";
  evidenceReferences: string[];
  status: VerificationStatus;
  reason: string;
}

export interface VerificationIssue {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  targetId?: string;
}

export interface VerificationReport {
  status: VerificationStatus;
  criteria: CriterionEvaluationResult[];
  claims: ClaimVerificationResult[];
  sources: SourceVerificationResult[];
  artifacts: ArtifactVerificationResult[];
  issues: VerificationIssue[];
  counts: {
    requiredCriteriaEvaluated: number;
    criteriaSatisfied: number;
    criteriaFailed: number;
    unverifiedCriteria: number;
    claimsChecked: number;
    unsupportedClaims: number;
    sourcesRetrieved: number;
    artifactsValidated: number;
  };
  checkedAt: string;
}

export type CompletionOutcomeStatus =
  | "completed"
  | "partially_completed"
  | "failed"
  | "continue"
  | "awaiting_input";
