import { verifyScholarshipDeadline } from "@/core/scholarship/deadline-verifier";
import { deduplicateScholarships, type DeduplicationStats } from "@/core/scholarship/deduplicator";
import { evaluateScholarshipEligibility } from "@/core/scholarship/eligibility-engine";
import { rankScholarshipFindings } from "@/core/scholarship/ranking-engine";
import {
  SCHOLARSHIP_ELIGIBILITY_COLUMNS,
  SCHOLARSHIP_SHORTLIST_COLUMNS,
  SCHOLARSHIP_SOURCES_COLUMNS,
  SCHOLARSHIP_WORKBOOK_FILENAME,
  SCHOLARSHIP_WORKBOOK_SHEETS,
  type ExtractedScholarshipRecord,
  type VerifiedScholarshipFinding,
} from "@/core/scholarship/schemas";
import {
  formatSourceClassificationLabel,
  isOfficialAuthorityClassification,
  verifyScholarshipSourceAgainstEvidence,
} from "@/core/scholarship/source-verifier";
import { sanitizeSpreadsheetCellValue } from "@/lib/artifacts/security";
import type { StudentProfile } from "@/templates/scholarship-discovery/profile-schema";
import {
  generateSpreadsheetInputSchema,
  type GenerateSpreadsheetInput,
} from "@/tools/schemas";
import type { EvidenceRecord } from "@/types/evidence";

export interface BuildVerifiedFindingsResult {
  rankedFindings: VerifiedScholarshipFinding[];
  deduplicationStats: DeduplicationStats;
}

export function buildVerifiedScholarshipFindings(params: {
  extractedRecords: readonly ExtractedScholarshipRecord[];
  profile: StudentProfile;
  evidence: readonly EvidenceRecord[];
  runId: string;
  now?: Date;
}): BuildVerifiedFindingsResult {
  const { extractedRecords, profile, evidence, runId, now = new Date() } = params;

  const evaluated: VerifiedScholarshipFinding[] = extractedRecords.map(
    (extracted, idx) => {
      const deadline = verifyScholarshipDeadline({
        rawDeadline: extracted.deadlineRaw,
        parsedIsoDate: extracted.deadlineIsoDate,
        applicationStatusHint: extracted.applicationStatusHint,
        cycleNote: extracted.applicationCycleNote,
        now,
      });

      const eligibility = evaluateScholarshipEligibility(
        profile,
        extracted.eligibilityRules
      );

      const source = verifyScholarshipSourceAgainstEvidence({
        record: extracted,
        evidence,
        runId,
      });

      return {
        id: `sch_${idx + 1}`,
        extracted,
        deadline,
        eligibility,
        source,
        ranking: {
          totalScore: 0,
          deadlinePoints: 0,
          eligibilityPoints: 0,
          verificationPoints: 0,
          sourceAuthorityPoints: 0,
          completenessPoints: 0,
          explanation: "Pending ranking calculation.",
        },
        mergedSourceUrls: [
          extracted.sourceUrl,
          ...(extracted.officialUrl ? [extracted.officialUrl] : []),
        ],
      };
    }
  );

  const deduped = deduplicateScholarships(evaluated);
  const rankedFindings = rankScholarshipFindings(deduped.records);

  return {
    rankedFindings,
    deduplicationStats: deduped.stats,
  };
}

function safeCell(val: string | number | boolean | null): string | number | boolean | null {
  return sanitizeSpreadsheetCellValue(val);
}

function formatCriterionSummary(
  criterion: { status: string; reason: string }
): string {
  return `${criterion.status.toUpperCase()}: ${criterion.reason}`.slice(0, 480);
}

function formatApplicationAvailabilityLabel(status: string): string {
  switch (status) {
    case "open":
      return "Open (Verified)";
    case "expired":
      return "Expired / Closed";
    case "upcoming":
      return "Upcoming";
    case "requires_review":
      return "Requires Review";
    default:
      return "Unknown";
  }
}

function formatEligibilityAssessmentLabel(status: string): string {
  switch (status) {
    case "eligible":
      return "Eligible";
    case "potentially_eligible":
      return "Potentially Eligible";
    case "not_eligible":
      return "Not Eligible";
    default:
      return "Unknown";
  }
}

function formatEvidenceStatusLabel(source: VerifiedScholarshipFinding["source"]): string {
  const isOfficial = isOfficialAuthorityClassification(source.classification);
  switch (source.verificationStatus) {
    case "verified":
      return isOfficial
        ? "Verified Official Source (Excerpt Matched)"
        : "Retrieved Secondary Source (Excerpt Matched; Official Portal Unverified)";
    case "partially_verified":
      return isOfficial
        ? "Partially Verified Official Source (Truncated)"
        : "Retrieved Secondary Source (Truncated; Official Portal Unverified)";
    case "requires_review":
      return "Requires Review (Retrieved Source; Excerpt Unconfirmed)";
    case "contradicted":
      return "Contradicted Source Evidence";
    default:
      return "Unverified (Discovery Snippet Only)";
  }
}

export function buildScholarshipWorkbookInput(params: {
  findings: readonly VerifiedScholarshipFinding[];
  filename?: string;
  zeroMatchSummaryNote?: string;
  inspectedSourcesFallback?: Array<{ url: string; note: string }>;
}): GenerateSpreadsheetInput {
  const {
    findings,
    filename = SCHOLARSHIP_WORKBOOK_FILENAME,
    zeroMatchSummaryNote = "No qualifying scholarships could be verified from the researched sources for this student profile.",
    inspectedSourcesFallback = [],
  } = params;

  if (findings.length === 0) {
    const shortlistRows = [
      [
        safeCell("No qualifying scholarships verified"),
        safeCell("N/A"),
        safeCell("Unknown"),
        safeCell(inspectedSourcesFallback[0]?.url ?? "N/A"),
        safeCell("Secondary / Unverified Domain"),
        safeCell("Unknown"),
        safeCell("Unknown"),
        safeCell("Unknown"),
        safeCell(0),
        safeCell("None verified"),
        safeCell(zeroMatchSummaryNote),
        safeCell("Unverified (No Qualifying Match)"),
      ],
    ];

    const eligibilityRows = [
      [
        safeCell("No qualifying scholarships verified"),
        safeCell("unknown"),
        safeCell("unknown"),
        safeCell("unknown"),
        safeCell("unknown"),
        safeCell("unknown"),
        safeCell("No verified open opportunities matched the profile criteria."),
        safeCell("None"),
        safeCell("None"),
      ],
    ];

    const sourcesRows =
      inspectedSourcesFallback.length > 0
        ? inspectedSourcesFallback.map((src) => [
            safeCell("Checked candidate source"),
            safeCell(src.url),
            safeCell("Unknown"),
            safeCell("Secondary / Unverified Domain"),
            safeCell(new Date().toISOString()),
            safeCell("Unverified (Checked Source; No Match)"),
            safeCell("No qualifying scholarship match verified."),
            safeCell(src.note),
          ])
        : [
            [
              safeCell("No qualifying scholarships verified"),
              safeCell("N/A"),
              safeCell("Unknown"),
              safeCell("Secondary / Unverified Domain"),
              safeCell(new Date().toISOString()),
              safeCell("Unverified (No Match)"),
              safeCell("No verified primary scholarship records extracted."),
              safeCell(zeroMatchSummaryNote),
            ],
          ];

    return generateSpreadsheetInputSchema.parse({
      filename,
      sheets: [
        {
          name: SCHOLARSHIP_WORKBOOK_SHEETS[0],
          columns: [...SCHOLARSHIP_SHORTLIST_COLUMNS],
          rows: shortlistRows,
        },
        {
          name: SCHOLARSHIP_WORKBOOK_SHEETS[1],
          columns: [...SCHOLARSHIP_ELIGIBILITY_COLUMNS],
          rows: eligibilityRows,
        },
        {
          name: SCHOLARSHIP_WORKBOOK_SHEETS[2],
          columns: [...SCHOLARSHIP_SOURCES_COLUMNS],
          rows: sourcesRows,
        },
      ],
    });
  }

  const shortlistRows = findings.map((f) => {
    const unresolvedList = [
      ...f.eligibility.missingCriteria,
      ...(f.deadline.status !== "open" ? [`Deadline: ${f.deadline.reason}`] : []),
      ...(!f.source.officialUrl
        ? ["Official provider/government application URL not independently verified."]
        : []),
    ];
    const unresolvedNote =
      unresolvedList.length > 0
        ? `${unresolvedList.join(" | ")} (${f.ranking.explanation})`.slice(0, 480)
        : `None identified (${f.ranking.explanation})`.slice(0, 480);

    return [
      safeCell(f.extracted.name),
      safeCell(f.extracted.provider),
      safeCell(f.source.officialUrl ?? "Unknown"),
      safeCell(f.source.sourceUrl),
      safeCell(formatSourceClassificationLabel(f.source.classification)),
      safeCell(f.deadline.parsedIsoDate ?? f.deadline.rawDeadline ?? "Unknown"),
      safeCell(formatApplicationAvailabilityLabel(f.deadline.status)),
      safeCell(formatEligibilityAssessmentLabel(f.eligibility.overallStatus)),
      safeCell(f.ranking.totalScore),
      safeCell(f.extracted.awardBenefit),
      safeCell(unresolvedNote),
      safeCell(formatEvidenceStatusLabel(f.source)),
    ];
  });

  const eligibilityRows = findings.map((f) => [
    safeCell(f.extracted.name),
    safeCell(formatCriterionSummary(f.eligibility.educationLevelFit)),
    safeCell(formatCriterionSummary(f.eligibility.geographyFit)),
    safeCell(formatCriterionSummary(f.eligibility.academicScoreFit)),
    safeCell(formatCriterionSummary(f.eligibility.streamFit)),
    safeCell(formatCriterionSummary(f.eligibility.financialNeedFit)),
    safeCell(
      f.eligibility.missingCriteria.length > 0
        ? f.eligibility.missingCriteria.join(" | ").slice(0, 480)
        : "None"
    ),
    safeCell(
      f.eligibility.matchingReasons.length > 0
        ? f.eligibility.matchingReasons.join(" | ").slice(0, 480)
        : "None"
    ),
    safeCell(
      f.eligibility.disqualifyingReasons.length > 0
        ? f.eligibility.disqualifyingReasons.join(" | ").slice(0, 480)
        : "None"
    ),
  ]);

  const sourcesRows = findings.map((f) => [
    safeCell(f.extracted.name),
    safeCell(f.source.sourceUrl),
    safeCell(f.source.officialUrl ?? "Unknown"),
    safeCell(formatSourceClassificationLabel(f.source.classification)),
    safeCell(f.source.retrievedAt ?? "Not retrieved"),
    safeCell(formatEvidenceStatusLabel(f.source)),
    safeCell(f.extracted.supportingExcerpt),
    safeCell(
      f.mergedSourceUrls.length > 1
        ? `${f.source.notes} Merged sources: ${f.mergedSourceUrls.join(", ")}`.slice(0, 480)
        : f.source.notes.slice(0, 480)
    ),
  ]);

  return generateSpreadsheetInputSchema.parse({
    filename,
    sheets: [
      {
        name: SCHOLARSHIP_WORKBOOK_SHEETS[0],
        columns: [...SCHOLARSHIP_SHORTLIST_COLUMNS],
        rows: shortlistRows,
      },
      {
        name: SCHOLARSHIP_WORKBOOK_SHEETS[1],
        columns: [...SCHOLARSHIP_ELIGIBILITY_COLUMNS],
        rows: eligibilityRows,
      },
      {
        name: SCHOLARSHIP_WORKBOOK_SHEETS[2],
        columns: [...SCHOLARSHIP_SOURCES_COLUMNS],
        rows: sourcesRows,
      },
    ],
  });
}
