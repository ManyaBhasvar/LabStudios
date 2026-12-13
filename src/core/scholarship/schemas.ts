import { z } from "zod";
import { SCORE_SCALES } from "@/templates/scholarship-discovery/profile-schema";

export const SCHOLARSHIP_WORKBOOK_FILENAME = "scholarship-discovery-results.xlsx" as const;

export const SCHOLARSHIP_RELEVANCE_RANK_LEGEND =
  "Legend / Note: Relevance Rank (0-100) is a sorting and research-prioritization metric. It is not a probability of eligibility, award acceptance, or current application availability." as const;

export const SCHOLARSHIP_WORKBOOK_SHEETS = [
  "Scholarship Shortlist",
  "Eligibility Analysis",
  "Sources & Verification",
] as const;

export const SCHOLARSHIP_SHORTLIST_COLUMNS = [
  "Scholarship Name",
  "Provider / Organization",
  "Official Application URL",
  "Research Source URL",
  "Source Classification",
  "Application Deadline",
  "Application Availability",
  "Eligibility Assessment",
  "Relevance Rank (0-100)",
  "Award / Benefit",
  "Missing / Unresolved Conditions",
  "Evidence Status",
] as const;

export const SCHOLARSHIP_ELIGIBILITY_COLUMNS = [
  "Scholarship Name",
  "Education Level Fit",
  "Geography Fit",
  "Academic Score Fit",
  "Stream / Field Fit",
  "Financial Need Fit",
  "Missing / Unknown Criteria",
  "Key Matching Reasons",
  "Disqualifying Reasons",
] as const;

export const SCHOLARSHIP_SOURCES_COLUMNS = [
  "Scholarship Name",
  "Research Source URL",
  "Official Application URL",
  "Source Classification",
  "Retrieved At",
  "Evidence Status",
  "Supporting Excerpt",
  "Notes",
] as const;

export const DEADLINE_STATUSES = [
  "open",
  "expired",
  "upcoming",
  "unknown",
  "requires_review",
] as const;

export type DeadlineStatus = (typeof DEADLINE_STATUSES)[number];

export const CRITERION_STATUSES = [
  "matched",
  "unmatched",
  "unknown",
  "requires_review",
] as const;

export type CriterionStatus = (typeof CRITERION_STATUSES)[number];

export const OVERALL_ELIGIBILITY_STATUSES = [
  "eligible",
  "potentially_eligible",
  "not_eligible",
  "unknown",
] as const;

export type OverallEligibilityStatus =
  (typeof OVERALL_ELIGIBILITY_STATUSES)[number];

export const SOURCE_CLASSIFICATIONS = [
  "official_government",
  "official_institution",
  "foundation_or_provider",
  "secondary_aggregator",
  "unknown",
] as const;

export type SourceClassification = (typeof SOURCE_CLASSIFICATIONS)[number];

export const conditionClauseSchema = z.object({
  field: z.enum([
    "education_level",
    "min_score",
    "country",
    "state",
    "stream",
    "citizenship",
    "income_cap",
    "study_destination",
  ]),
  expectedValues: z.array(z.string().trim().min(1).max(120)).min(1).max(5),
});

export const conditionGroupSchema = z.object({
  groupLabel: z.string().trim().min(1).max(120),
  logic: z.enum(["AND", "OR"]),
  clauses: z.array(conditionClauseSchema).min(1).max(5),
});

export type ConditionClause = z.infer<typeof conditionClauseSchema>;
export type ConditionGroup = z.infer<typeof conditionGroupSchema>;

export const scholarshipEligibilityRulesSchema = z.object({
  allowedEducationLevels: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  minScore: z
    .object({
      value: z.number().finite().min(0).max(100),
      scale: z.enum([...SCORE_SCALES, "percentile", "cgpa"]),
    })
    .nullable()
    .default(null),
  maxIncome: z
    .object({
      amount: z.number().finite().min(0).max(1_000_000_000),
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
      period: z.enum(["annual", "monthly"]).default("annual"),
    })
    .nullable()
    .default(null),
  allowedCountries: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  allowedStatesOrRegions: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  requiredStreams: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  requiredCitizenship: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  allowedStudyDestinations: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  conditionGroups: z.array(conditionGroupSchema).max(4).default([]),
  requiredAdmittedPrograms: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
  requiredCompletedLevels: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
  requiredDemographicGroup: z.string().trim().max(80).nullable().default(null),
  isFuturePipelineOnly: z.boolean().default(false),
  unverifiedCriteriaNotes: z.array(z.string().trim().min(1).max(200)).max(5).default([]),
});

export type ScholarshipEligibilityRules = z.infer<
  typeof scholarshipEligibilityRulesSchema
>;

export const extractedScholarshipSchema = z.object({
  name: z.string().trim().min(2).max(240),
  provider: z.string().trim().min(1).max(200),
  officialUrl: z.string().trim().max(500).nullable().default(null),
  sourceUrl: z.string().trim().min(1).max(500),
  awardBenefit: z.string().trim().max(300).default("Not specified"),
  deadlineRaw: z.string().trim().max(160).nullable().default(null),
  deadlineIsoDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  applicationStatusHint: z
    .enum(["open", "closed", "upcoming", "rolling", "unknown"])
    .default("unknown"),
  applicationCycleNote: z.string().trim().max(240).nullable().default(null),
  eligibilityRules: scholarshipEligibilityRulesSchema,
  supportingExcerpt: z.string().trim().min(1).max(600),
  extractionNotes: z.string().trim().max(300).default(""),
});

export type ExtractedScholarshipRecord = z.infer<
  typeof extractedScholarshipSchema
>;

export const extractedScholarshipBatchSchema = z.object({
  scholarships: z.array(extractedScholarshipSchema).max(5),
});

export type ExtractedScholarshipBatch = z.infer<
  typeof extractedScholarshipBatchSchema
>;

export const criterionEvaluationSchema = z.object({
  criterionName: z.string(),
  status: z.enum(CRITERION_STATUSES),
  reason: z.string(),
});

export type CriterionEvaluation = z.infer<typeof criterionEvaluationSchema>;

export const eligibilityEvaluationSchema = z.object({
  overallStatus: z.enum(OVERALL_ELIGIBILITY_STATUSES),
  educationLevelFit: criterionEvaluationSchema,
  geographyFit: criterionEvaluationSchema,
  academicScoreFit: criterionEvaluationSchema,
  streamFit: criterionEvaluationSchema,
  citizenshipFit: criterionEvaluationSchema,
  financialNeedFit: criterionEvaluationSchema,
  conditionGroupResults: z.array(criterionEvaluationSchema),
  missingCriteria: z.array(z.string()),
  matchingReasons: z.array(z.string()),
  disqualifyingReasons: z.array(z.string()),
});

export type EligibilityEvaluationResult = z.infer<
  typeof eligibilityEvaluationSchema
>;

export const deadlineVerificationSchema = z.object({
  rawDeadline: z.string().nullable(),
  parsedIsoDate: z.string().nullable(),
  status: z.enum(DEADLINE_STATUSES),
  reason: z.string(),
  checkedAt: z.string().datetime(),
});

export type DeadlineVerificationResult = z.infer<
  typeof deadlineVerificationSchema
>;

export const sourceVerificationSummarySchema = z.object({
  sourceUrl: z.string(),
  officialUrl: z.string().nullable(),
  classification: z.enum(SOURCE_CLASSIFICATIONS),
  evidenceId: z.string().nullable(),
  retrievedAt: z.string().nullable(),
  verificationStatus: z.enum([
    "verified",
    "partially_verified",
    "unverified",
    "contradicted",
    "unknown",
    "requires_review",
  ]),
  excerptMatched: z.boolean(),
  notes: z.string(),
});

export type ScholarshipSourceVerification = z.infer<
  typeof sourceVerificationSummarySchema
>;

export const rankingBreakdownSchema = z.object({
  totalScore: z.number().min(0).max(100),
  deadlinePoints: z.number(),
  eligibilityPoints: z.number(),
  verificationPoints: z.number(),
  sourceAuthorityPoints: z.number(),
  completenessPoints: z.number(),
  explanation: z.string(),
});

export type RankingBreakdown = z.infer<typeof rankingBreakdownSchema>;

export const verifiedScholarshipFindingSchema = z.object({
  id: z.string(),
  extracted: extractedScholarshipSchema,
  deadline: deadlineVerificationSchema,
  eligibility: eligibilityEvaluationSchema,
  source: sourceVerificationSummarySchema,
  ranking: rankingBreakdownSchema,
  mergedSourceUrls: z.array(z.string()).default([]),
});

export type VerifiedScholarshipFinding = z.infer<
  typeof verifiedScholarshipFindingSchema
>;
