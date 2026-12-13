import { verifyScholarshipDeadline } from "@/core/scholarship/deadline-verifier";
import { deduplicateScholarships, type DeduplicationStats } from "@/core/scholarship/deduplicator";
import { evaluateScholarshipEligibility } from "@/core/scholarship/eligibility-engine";
import { rankScholarshipFindings } from "@/core/scholarship/ranking-engine";
import {
  SCHOLARSHIP_ELIGIBILITY_COLUMNS,
  SCHOLARSHIP_RELEVANCE_RANK_LEGEND,
  SCHOLARSHIP_SHORTLIST_COLUMNS,
  SCHOLARSHIP_SOURCES_COLUMNS,
  SCHOLARSHIP_WORKBOOK_FILENAME,
  SCHOLARSHIP_WORKBOOK_SHEETS,
  type ExtractedScholarshipRecord,
  extractedScholarshipBatchSchema,
  extractedScholarshipSchema,
  type VerifiedScholarshipFinding,
} from "@/core/scholarship/schemas";
import {
  formatSourceClassificationLabel,
  isOfficialAuthorityClassification,
  verifyScholarshipSourceAgainstEvidence,
} from "@/core/scholarship/source-verifier";
import { sanitizeSpreadsheetCellValue } from "@/lib/artifacts/security";
import { buildEvidenceLedger, normalizeExcerptText } from "@/core/verification/evidence-ledger";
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

/** Convert the existing spreadsheet proposal to server-evaluated scholarship
 * content before it can reach private storage. Legacy cell-only proposals retain
 * useful leads, but cannot confer eligibility or application availability. */
/**
 * Normalize only demonstrably safe representation differences in a scholarship
 * spreadsheet proposal before schema validation:
 * - explicit null eligibility rules mean "no verified conditions" (never a match)
 * - omitted worksheet rows are rebuilt from validated structured records
 * Malformed rows, unknown fields and invented records are never accepted.
 */
export function normalizeScholarshipSpreadsheetArguments(
  raw: unknown
): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return (raw ?? {}) as Record<string, unknown>;
  }
  const args = { ...(raw as Record<string, unknown>) };
  const records = args.scholarshipRecords;
  if (Array.isArray(records)) {
    args.scholarshipRecords = records.map((record) => {
      if (typeof record !== "object" || record === null || Array.isArray(record)) {
        return record;
      }
      const copy = { ...(record as Record<string, unknown>) };
      if (copy.eligibilityRules === null || copy.eligibilityRules === undefined) {
        copy.eligibilityRules = {};
      }
      return copy;
    });
  }
  const hasSheets = Array.isArray(args.sheets) && args.sheets.length > 0;
  if (!hasSheets && Array.isArray(records) && records.length > 0) {
    // The trusted builder owns all worksheet structure. These placeholder
    // sheets let the proposal reach deterministic re-evaluation; they never
    // create eligibility, deadlines or records.
    args.sheets = buildScholarshipWorkbookInput({ findings: [] }).sheets;
    if (typeof args.filename !== "string" || args.filename.trim().length === 0) {
      args.filename = SCHOLARSHIP_WORKBOOK_FILENAME;
    }
  }
  return args;
}

export function evaluateScholarshipWorkbookProposal(params: {
  arguments: Record<string, unknown>; profile: StudentProfile | null;
  evidence: readonly EvidenceRecord[]; runId: string;
}): ReturnType<typeof buildScholarshipWorkbookInput> {
  const proposed = generateSpreadsheetInputSchema.parse(
    normalizeScholarshipSpreadsheetArguments(params.arguments)
  );
  const structured = extractedScholarshipBatchSchema.safeParse({ scholarships: proposed.scholarshipRecords ?? [] });
  const shortlist = proposed.sheets.find((sheet) => sheet.name === SCHOLARSHIP_WORKBOOK_SHEETS[0]);
  const sources = proposed.sheets.find((sheet) => sheet.name === SCHOLARSHIP_WORKBOOK_SHEETS[2]);
  const cell = (value: unknown) => value == null ? "" : String(value);
  const records = structured.success && structured.data.scholarships.length > 0 ? structured.data.scholarships :
    (shortlist?.rows ?? []).flatMap((row) => {
      const name = cell(row[0]);
      if (!name || /^(?:legend|note|no qualifying|n\/a)/i.test(name)) return [];
      const sourceRow = sources?.rows.find((candidate) => cell(candidate[0]).toLowerCase() === name.toLowerCase());
      const parsed = extractedScholarshipSchema.safeParse({ name, provider: cell(row[1]) || "Unknown",
        sourceUrl: cell(sourceRow?.[1]) || cell(row[3]), officialUrl: null,
        awardBenefit: "Unverified benefit — consult retrieved sources", eligibilityRules: {
          unverifiedCriteriaNotes: ["Cell-only proposal has no validated structured eligibility conditions."] },
        supportingExcerpt: cell(sourceRow?.[6]) || "No supporting excerpt supplied." });
      return parsed.success ? [parsed.data] : [];
    });
  const findings = params.profile ? buildVerifiedScholarshipFindings({ extractedRecords: records,
    profile: params.profile, evidence: params.evidence, runId: params.runId }).rankedFindings : [];
  return { ...buildScholarshipWorkbookInput({ findings, filename: proposed.filename,
    inspectedSourcesFallback: params.evidence.filter((e) => e.run_id === params.runId && e.source_url)
      .map((e) => ({ url: e.source_url!, note: "Inspected source; no verified qualifying result established." })) }),
    scholarshipRecords: records };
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
      let deadline = verifyScholarshipDeadline({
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

      const trustedSource = isOfficialAuthorityClassification(source.classification) &&
        source.verificationStatus === "verified" && source.excerptMatched;
      const entry = buildEvidenceLedger(evidence, runId).find((e) => e.evidenceId === source.evidenceId);
      const body = normalizeExcerptText(entry?.fullText ?? entry?.excerpt ?? "").toLowerCase();
      const rules = extracted.eligibilityRules;
      const omittedRestrictedCondition =
        (!rules.requiredDemographicGroup && /\b(?:girls? only|women only|female students?|only (?:for )?(?:girls?|women))\b/i.test(body)) ||
        (!rules.maxIncome && /\b(?:family|household|parental) income\b/i.test(body) && !/no income (?:limit|ceiling)/i.test(body)) ||
        /\b(?:government school|recognized school|caste certificate|required category)\b/i.test(body);
      const contains = (value: string) => body.replace(/,/g, "").includes(value.toLowerCase().replace(/_/g, " ").replace(/,/g, ""));
      const conditionsSupported = trustedSource && !omittedRestrictedCondition && body.includes(extracted.name.toLowerCase()) &&
        rules.allowedEducationLevels.every((value) => contains(value) ||
          (value === "higher_secondary" && /class (?:11|12)|higher secondary/.test(body))) &&
        [...rules.allowedCountries, ...rules.allowedStatesOrRegions, ...rules.requiredStreams,
          ...rules.requiredCitizenship, ...rules.allowedStudyDestinations,
          ...rules.requiredAdmittedPrograms, ...rules.requiredCompletedLevels].every(contains) &&
        (!rules.minScore || new RegExp(`\\b${rules.minScore.value}\\s*(?:${rules.minScore.scale === "percentage" ? "%|percent(?:age)?(?!ile)" : rules.minScore.scale})`, "i").test(body)) &&
        (!rules.maxIncome || (contains(String(rules.maxIncome.amount)) && contains(rules.maxIncome.currency) && contains(rules.maxIncome.period))) &&
        rules.conditionGroups.length === 0;
      if (!conditionsSupported) {
        for (const dimension of [eligibility.educationLevelFit, eligibility.geographyFit,
          eligibility.academicScoreFit, eligibility.streamFit, eligibility.citizenshipFit,
          eligibility.financialNeedFit, ...eligibility.conditionGroupResults]) {
          if (dimension.status === "matched" || dimension.status === "unmatched") {
            dimension.status = "requires_review";
            dimension.reason = "Unverified eligibility criterion: retrieved authoritative evidence has not established this condition.";
          }
        }
        eligibility.overallStatus = "unknown";
        eligibility.matchingReasons = [];
        eligibility.disqualifyingReasons = [];
        eligibility.missingCriteria.push("Eligibility conditions require authoritative source verification.");
      }
      if (trustedSource && body.includes(extracted.name.toLowerCase())) {
        if (/\b(?:admi(?:tted|ssion)\b[^.]{0,80}\b(?:degree|diploma|undergraduate)|12th pass|completed class 12)\b/i.test(body) &&
          ["middle_school", "high_school", "higher_secondary"].includes(profile.educationLevel)) {
          eligibility.educationLevelFit = { criterionName: "Education Level", status: "unmatched",
            reason: "Retrieved authoritative criteria require completed qualifying education or post-secondary admission; the saved profile is school-only." };
          eligibility.overallStatus = "not_eligible";
          eligibility.disqualifyingReasons.push(eligibility.educationLevelFit.reason);
        }
        if (/\bpercentile\b/i.test(body) && profile.academicScore?.scale === "percentage") {
          eligibility.academicScoreFit = { criterionName: "Academic Score", status: "requires_review",
            reason: "A percentage score does not establish the percentile required in retrieved authoritative evidence." };
          if (eligibility.overallStatus === "eligible") eligibility.overallStatus = "potentially_eligible";
          eligibility.missingCriteria.push("Verified compatible academic score scale required.");
        }
      }
      if (!trustedSource || !body.includes(extracted.name.toLowerCase()) ||
        (deadline.parsedIsoDate && !body.includes(deadline.parsedIsoDate) && !body.includes((extracted.deadlineRaw ?? "").toLowerCase())) ||
        (deadline.status === "open" && !/applications? (?:are )?open|apply (?:online )?(?:before|by)|rolling|accepting applications/i.test(body))) {
        deadline = { ...deadline, status: "unknown", parsedIsoDate: null,
          reason: "Current application availability is not established by retrieved authoritative evidence." };
      }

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
  criterion: { status: string; reason: string },
  source?: VerifiedScholarshipFinding["source"]
): string {
  const isUnverifiedOrSecondary =
    source &&
    (!isOfficialAuthorityClassification(source.classification) ||
      source.verificationStatus === "unverified" ||
      source.verificationStatus === "requires_review");

  switch (criterion.status) {
    case "matched":
      return (
        isUnverifiedOrSecondary
          ? `UNVERIFIED (Secondary Source Only): ${criterion.reason}`
          : `SATISFIED (Verified): ${criterion.reason}`
      ).slice(0, 480);
    case "unmatched":
      return `NOT SATISFIED: ${criterion.reason}`.slice(0, 480);
    case "requires_review":
      return `REQUIRES REVIEW: ${criterion.reason}`.slice(0, 480);
    default:
      return `UNKNOWN: ${criterion.reason}`.slice(0, 480);
  }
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

function formatEligibilityAssessmentLabel(
  status: string,
  source?: VerifiedScholarshipFinding["source"]
): string {
  const isSecondaryOnly =
    source && !isOfficialAuthorityClassification(source.classification);
  switch (status) {
    case "eligible":
      return isSecondaryOnly ? "Potentially Eligible (Requires Official Verification)" : "Eligible";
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
      [
        safeCell(SCHOLARSHIP_RELEVANCE_RANK_LEGEND),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
        safeCell(""),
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
      safeCell(formatEligibilityAssessmentLabel(f.eligibility.overallStatus, f.source)),
      safeCell(f.ranking.totalScore),
      safeCell(f.extracted.awardBenefit),
      safeCell(unresolvedNote),
      safeCell(formatEvidenceStatusLabel(f.source)),
    ];
  });

  const shortlistRowsWithLegend = [
    ...shortlistRows,
    [
      safeCell(SCHOLARSHIP_RELEVANCE_RANK_LEGEND),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
      safeCell(""),
    ],
  ];

  const eligibilityRows = findings.map((f) => [
    safeCell(f.extracted.name),
    safeCell(formatCriterionSummary(f.eligibility.educationLevelFit, f.source)),
    safeCell(formatCriterionSummary(f.eligibility.geographyFit, f.source)),
    safeCell(formatCriterionSummary(f.eligibility.academicScoreFit, f.source)),
    safeCell(formatCriterionSummary(f.eligibility.streamFit, f.source)),
    safeCell(formatCriterionSummary(f.eligibility.financialNeedFit, f.source)),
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
        rows: shortlistRowsWithLegend,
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
