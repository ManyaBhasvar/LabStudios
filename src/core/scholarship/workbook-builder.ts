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
import { verifyScholarshipSourceAgainstEvidence } from "@/core/scholarship/source-verifier";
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
        safeCell("N/A"),
        safeCell("N/A"),
        safeCell("unknown"),
        safeCell("unknown"),
        safeCell(0),
        safeCell("None verified"),
        safeCell(zeroMatchSummaryNote),
        safeCell("verified"),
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
            safeCell("unknown"),
            safeCell(new Date().toISOString()),
            safeCell("unverified"),
            safeCell("No qualifying scholarship match verified."),
            safeCell(src.note),
          ])
        : [
            [
              safeCell("No qualifying scholarships verified"),
              safeCell("N/A"),
              safeCell("unknown"),
              safeCell(new Date().toISOString()),
              safeCell("unverified"),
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

  const shortlistRows = findings.map((f) => [
    safeCell(f.extracted.name),
    safeCell(f.extracted.provider),
    safeCell(f.extracted.officialUrl ?? f.extracted.sourceUrl),
    safeCell(f.deadline.parsedIsoDate ?? f.deadline.rawDeadline ?? "Unknown"),
    safeCell(f.deadline.status),
    safeCell(f.eligibility.overallStatus),
    safeCell(f.ranking.totalScore),
    safeCell(f.extracted.awardBenefit),
    safeCell(`${f.deadline.reason} (${f.ranking.explanation})`.slice(0, 480)),
    safeCell(f.source.verificationStatus),
  ]);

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
    safeCell(f.source.classification),
    safeCell(f.source.retrievedAt ?? "Not retrieved"),
    safeCell(f.source.verificationStatus),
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
