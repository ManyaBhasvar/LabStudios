import ExcelJS from "exceljs";
import {
  SCHOLARSHIP_WORKBOOK_SHEETS,
  type VerifiedScholarshipFinding,
} from "@/core/scholarship/schemas";
import { classifyScholarshipSourceUrl } from "@/core/scholarship/source-verifier";
import { buildScholarshipWorkbookInput } from "@/core/scholarship/workbook-builder";
import type { PendingRunEvent } from "@/core/telemetry/events";
import { buildRunEvent } from "@/core/telemetry/events";
import { buildEvidenceLedger } from "@/core/verification/evidence-ledger";
import type {
  VerificationIssue,
  VerificationStatus,
} from "@/core/verification/schemas";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { StudentProfile } from "@/templates/scholarship-discovery/profile-schema";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";

export interface ScholarshipObjectiveRequirements {
  requestedCount: number | null;
  requiresVerifiedOpen: boolean;
  minVerifiedOpenRequired: number;
  isGeneralAssessment: boolean;
}

export interface ScholarshipDeliverableVerificationResult {
  passed: boolean;
  status: VerificationStatus;
  issues: VerificationIssue[];
  events: PendingRunEvent[];
  inspectedSheetNames: string[];
  inspectedShortlistRows: number;
  unretrievedUrlsFound: string[];
  formulaInjectionSafe: boolean;
  requestedCount: number | null;
  requiresVerifiedOpen: boolean;
  verifiedOpenSuitableCount: number;
  distinctDiscoveredCount: number;
  unresolvedRequirements: string[];
  suggestedAdaptationHint?: string;
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export function extractScholarshipObjectiveRequirements(
  userRequest?: string,
  successCriteria?: readonly string[]
): ScholarshipObjectiveRequirements {
  const objectiveText = (userRequest ?? "").trim();
  const criteriaText = (successCriteria ?? []).join(" ");
  const combined = `${objectiveText} ${criteriaText}`.trim();

  if (!combined) {
    return {
      requestedCount: null,
      requiresVerifiedOpen: false,
      minVerifiedOpenRequired: 0,
      isGeneralAssessment: false,
    };
  }

  // Parse requested scholarship count ONLY from user objective or explicit custom criteria,
  // ignoring academic grade/class numerals like "Class 11 scholarship" or "Grade 12 fellowships".
  const countSource = objectiveText || combined;
  const countRegex =
    /\b(?:at\s+least\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:distinct\s+)?(?:suitable\s+|verified\s+|currently\s+|open\s+|active\s+|eligible\s+|potentially\s+eligible\s+|matching\s+|qualifying\s+)*(?:scholarships?|fellowships?|grants?|opportunities|matches)\b/gi;

  let requestedCount: number | null = null;
  for (const m of countSource.matchAll(countRegex)) {
    const matchIndex = m.index ?? 0;
    const prefixSlice = countSource.slice(Math.max(0, matchIndex - 24), matchIndex);
    if (/\b(?:class|grade|std|standard|year|sem|semester)\s*$/i.test(prefixSlice)) {
      continue;
    }
    const rawNum = m[1].toLowerCase();
    const parsedNum = WORD_NUMBERS[rawNum] ?? Number.parseInt(rawNum, 10);
    if (Number.isFinite(parsedNum) && parsedNum >= 1 && parsedNum <= 20) {
      requestedCount = parsedNum;
      break;
    }
  }

  const isGeneralAssessment =
    /\b(?:general\s+(?:research\s+)?assessment|research\s+assessment|landscape\s+assessment|feasibility\s+(?:check|study|assessment)|overview\s+assessment|even\s+(?:if|when)\s+no\s+(?:currently\s+)?open)\b/i.test(
      objectiveText
    );

  const explicitVerifiedOpenAsk =
    /\b(?:verified\s+(?:currently\s+)?open|currently\s+open|open\s+(?:scholarships?|fellowships?|grants?|opportunities|matches)|open\s+and\s+(?:potentially\s+)?eligible)\b/i.test(
      objectiveText
    ) &&
    !/\bprioritize\b/i.test(objectiveText);

  const requiresVerifiedOpen =
    !isGeneralAssessment &&
    (explicitVerifiedOpenAsk ||
      (requestedCount !== null && /\b(?:open|verified|active)\b/i.test(objectiveText)));

  const minVerifiedOpenRequired = isGeneralAssessment
    ? 0
    : requestedCount !== null
      ? requestedCount
      : requiresVerifiedOpen
        ? 1
        : 0;

  return {
    requestedCount,
    requiresVerifiedOpen,
    minVerifiedOpenRequired,
    isGeneralAssessment,
  };
}

const FORMULA_INJECTION_CELL_RE = /^[=+\-@]/;

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string") return val.trim();
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (typeof val === "object" && "text" in (val as Record<string, unknown>)) {
    return String((val as { text?: unknown }).text ?? "").trim();
  }
  return String(val).trim();
}

function canonicalizeUrlSetEntry(url: string): string {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ");
}

export async function verifyScholarshipDeliverable(params: {
  ownerId: string;
  runId: string;
  artifacts: readonly ArtifactRecord[];
  artifactStorage: PrivateArtifactStorageService;
  evidence: readonly EvidenceRecord[];
  requirePrimaryWebpageRead?: boolean;
  verifiedFindings?: readonly VerifiedScholarshipFinding[];
  userRequest?: string;
  successCriteria?: readonly string[];
  studentProfile?: Partial<StudentProfile>;
}): Promise<ScholarshipDeliverableVerificationResult> {
  const {
    ownerId,
    runId,
    artifacts,
    artifactStorage,
    evidence,
    requirePrimaryWebpageRead = true,
    verifiedFindings,
    userRequest,
    successCriteria,
    studentProfile,
  } = params;

  const objectiveReqs = extractScholarshipObjectiveRequirements(
    userRequest,
    successCriteria
  );
  const issues: VerificationIssue[] = [];
  const events: PendingRunEvent[] = [];

  const readyXlsx = artifacts.filter(
    (a) => a.status === "ready" && a.file_format === "xlsx"
  );

  if (readyXlsx.length === 0) {
    issues.push({
      code: "SCHOLARSHIP_WORKBOOK_MISSING",
      severity: "error",
      message:
        "No ready scholarship Excel workbook artifact was found for this run.",
    });
    return {
      passed: false,
      status: "unverified",
      issues,
      events,
      inspectedSheetNames: [],
      inspectedShortlistRows: 0,
      unretrievedUrlsFound: [],
      formulaInjectionSafe: true,
      requestedCount: objectiveReqs.requestedCount,
      requiresVerifiedOpen: objectiveReqs.requiresVerifiedOpen,
      verifiedOpenSuitableCount: 0,
      distinctDiscoveredCount: 0,
      unresolvedRequirements: [
        "Missing downloadable scholarship-discovery-results.xlsx workbook.",
      ],
      suggestedAdaptationHint:
        "Generate scholarship-discovery-results.xlsx using generate_spreadsheet with Scholarship Shortlist, Eligibility Analysis, and Sources & Verification worksheets.",
    };
  }

  const latestWorkbookArtifact = [...readyXlsx].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  )[0];
  let workbookBuffer: Uint8Array;
  try {
    const downloaded = await artifactStorage.downloadArtifact(
      ownerId,
      latestWorkbookArtifact.id
    );
    workbookBuffer = downloaded.bytes;
  } catch (err) {
    issues.push({
      code: "SCHOLARSHIP_WORKBOOK_UNREADABLE",
      severity: "error",
      message: `Unable to read generated workbook from private storage: ${err instanceof Error ? err.message : "unknown error"}.`,
      targetId: latestWorkbookArtifact.id,
    });
    return {
      passed: false,
      status: "unverified",
      issues,
      events,
      inspectedSheetNames: [],
      inspectedShortlistRows: 0,
      unretrievedUrlsFound: [],
      formulaInjectionSafe: true,
      requestedCount: objectiveReqs.requestedCount,
      requiresVerifiedOpen: objectiveReqs.requiresVerifiedOpen,
      verifiedOpenSuitableCount: 0,
      distinctDiscoveredCount: 0,
      unresolvedRequirements: [
        "Generated scholarship workbook could not be read from private storage.",
      ],
    };
  }

  const workbook = new ExcelJS.Workbook();
  try {
    const exactArrayBuffer = workbookBuffer.buffer.slice(
      workbookBuffer.byteOffset,
      workbookBuffer.byteOffset + workbookBuffer.byteLength
    ) as ArrayBuffer;
    await workbook.xlsx.load(exactArrayBuffer);
  } catch (err) {
    issues.push({
      code: "SCHOLARSHIP_WORKBOOK_CORRUPT",
      severity: "error",
      message: `Generated XLSX workbook failed ExcelJS parsing: ${err instanceof Error ? err.message : "corrupt file"}.`,
      targetId: latestWorkbookArtifact.id,
    });
    return {
      passed: false,
      status: "unverified",
      issues,
      events,
      inspectedSheetNames: [],
      inspectedShortlistRows: 0,
      unretrievedUrlsFound: [],
      formulaInjectionSafe: true,
      requestedCount: objectiveReqs.requestedCount,
      requiresVerifiedOpen: objectiveReqs.requiresVerifiedOpen,
      verifiedOpenSuitableCount: 0,
      distinctDiscoveredCount: 0,
      unresolvedRequirements: ["Generated scholarship workbook is unreadable or corrupt."],
    };
  }

  const inspectedSheetNames = workbook.worksheets.map((ws) => ws.name);
  const missingSheets = SCHOLARSHIP_WORKBOOK_SHEETS.filter(
    (reqName) =>
      !inspectedSheetNames.some(
        (actual) => normalizeHeader(actual) === normalizeHeader(reqName)
      )
  );

  if (missingSheets.length > 0) {
    issues.push({
      code: "SCHOLARSHIP_MISSING_WORKSHEETS",
      severity: "error",
      message: `Workbook is missing required worksheet(s): ${missingSheets.join(", ")}.`,
      targetId: latestWorkbookArtifact.id,
    });
  }

  let formulaInjectionSafe = true;
  for (const ws of workbook.worksheets) {
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        const text = cellToString(cell.value);
        if (text && FORMULA_INJECTION_CELL_RE.test(text)) {
          formulaInjectionSafe = false;
        }
      });
    });
  }

  if (!formulaInjectionSafe) {
    issues.push({
      code: "SCHOLARSHIP_FORMULA_INJECTION_RISK",
      severity: "error",
      message:
        "Generated workbook contains an unsanitized cell beginning with a spreadsheet formula prefix.",
      targetId: latestWorkbookArtifact.id,
    });
  }

  // Build authorized URL ledger from retrieved evidence (and search results)
  const ledger = buildEvidenceLedger(evidence, runId);
  const retrievedPrimaryUrls = new Set<string>();
  const discoveryUrls = new Set<string>();
  for (const entry of ledger) {
    if (entry.runId !== runId || !entry.sourceUrl) continue;
    const norm = canonicalizeUrlSetEntry(entry.sourceUrl);
    if (entry.category === "retrieved_source") {
      retrievedPrimaryUrls.add(norm);
    } else if (entry.category === "discovery_snippet") {
      discoveryUrls.add(norm);
    }
  }

  const shortlistSheet = workbook.worksheets.find(
    (ws) => normalizeHeader(ws.name) === normalizeHeader(SCHOLARSHIP_WORKBOOK_SHEETS[0])
  );
  const eligibilitySheet = workbook.worksheets.find(
    (ws) => normalizeHeader(ws.name) === normalizeHeader(SCHOLARSHIP_WORKBOOK_SHEETS[1])
  );
  const sourcesSheet = workbook.worksheets.find(
    (ws) => normalizeHeader(ws.name) === normalizeHeader(SCHOLARSHIP_WORKBOOK_SHEETS[2])
  );

  let inspectedShortlistRows = 0;
  let realScholarshipRowsCount = 0;
  const distinctScholarshipNames = new Set<string>();
  const verifiedOpenSuitableNames = new Set<string>();
  const unretrievedUrlsFound: string[] = [];
  const snippetOnlyRecommendedNames: string[] = [];
  const secondaryLabeledOfficialFindings: string[] = [];
  const inventedPercentageFindings: string[] = [];

  const isPlaceholderUrl = (raw: string): boolean => {
    const trimmed = raw.trim();
    return (
      !trimmed ||
      /^(?:n\/a|none|unknown|not confirmed|unverified)$/i.test(trimmed)
    );
  };

  // 1. Inspect Sources & Verification sheet first so shortlist & eligibility checks can cross-reference retrieved URLs/excerpts
  const ledgerTextByUrl = new Map<string, string>();
  for (const entry of ledger) {
    if (entry.runId === runId && entry.sourceUrl) {
      const canon = canonicalizeUrlSetEntry(entry.sourceUrl);
      const text = `${entry.fullText ?? ""}\n${entry.excerpt ?? ""}`.trim();
      if (text) {
        ledgerTextByUrl.set(canon, `${ledgerTextByUrl.get(canon) ?? ""}\n${text}`);
      }
    }
  }

  const sourceRowsByScholarship = new Map<
    string,
    {
      hasRetrievedPrimary: boolean;
      hasOfficialRetrieved: boolean;
      hasSecondaryOrUnverified: boolean;
      hasExcerpt: boolean;
      evidenceText: string;
    }
  >();
  let realSourceRowsCount = 0;
  let sourceRowsWithEvidenceCount = 0;

  if (sourcesSheet && sourcesSheet.rowCount >= 2) {
    const srcHeaders: string[] = [];
    sourcesSheet.getRow(1).eachCell((c) => srcHeaders.push(cellToString(c.value)));
    const srcNameIdx = srcHeaders.findIndex((h) =>
      normalizeHeader(h).includes("scholarship name")
    );
    const srcOfficialUrlIdx = srcHeaders.findIndex((h) => {
      const n = normalizeHeader(h);
      return n === "official application url" || n === "official url";
    });
    const srcResearchUrlIdx = srcHeaders.findIndex((h, idx) => {
      if (idx === srcOfficialUrlIdx) return false;
      const n = normalizeHeader(h);
      return (
        n === "research source url" ||
        n === "source url" ||
        n.includes("source url") ||
        n.includes("url")
      );
    });
    const srcClassIdx = srcHeaders.findIndex((h) =>
      normalizeHeader(h).includes("source classification")
    );
    const srcStatusIdx = srcHeaders.findIndex((h) => {
      const n = normalizeHeader(h);
      return n.includes("evidence status") || n.includes("verification status");
    });
    const srcExcerptIdx = srcHeaders.findIndex((h) =>
      normalizeHeader(h).includes("supporting excerpt")
    );

    for (let r = 2; r <= sourcesSheet.rowCount; r += 1) {
      const row = sourcesSheet.getRow(r);
      const sName = srcNameIdx >= 0 ? cellToString(row.getCell(srcNameIdx + 1).value) : "";
      const researchUrlVal =
        srcResearchUrlIdx >= 0 ? cellToString(row.getCell(srcResearchUrlIdx + 1).value) : "";
      const officialUrlVal =
        srcOfficialUrlIdx >= 0 ? cellToString(row.getCell(srcOfficialUrlIdx + 1).value) : "";
      const urlVal = !isPlaceholderUrl(researchUrlVal) ? researchUrlVal : officialUrlVal;
      const srcClassVal =
        srcClassIdx >= 0 ? cellToString(row.getCell(srcClassIdx + 1).value).toLowerCase() : "";
      const vStatus =
        srcStatusIdx >= 0 ? cellToString(row.getCell(srcStatusIdx + 1).value).toLowerCase() : "";
      const excerptVal =
        srcExcerptIdx >= 0 ? cellToString(row.getCell(srcExcerptIdx + 1).value) : "";

      const isFallbackSrcRow =
        !sName && isPlaceholderUrl(urlVal)
          ? true
          : /^(?:legend\b|note\b|summary\b)/i.test(sName) ||
            /\bno qualifying|\bchecked candidate source/i.test(sName) ||
            isPlaceholderUrl(urlVal);

      let inRetrieved = false;
      let hasOfficialRet = false;
      let combinedLedgerText = excerptVal;
      for (const candidateUrl of [researchUrlVal, officialUrlVal]) {
        if (!isPlaceholderUrl(candidateUrl)) {
          const normUrl = canonicalizeUrlSetEntry(candidateUrl);
          const urlRetrieved = retrievedPrimaryUrls.has(normUrl);
          if (urlRetrieved) {
            inRetrieved = true;
            const cls = classifyScholarshipSourceUrl(candidateUrl);
            if (
              cls === "official_government" ||
              cls === "official_institution" ||
              cls === "foundation_or_provider"
            ) {
              hasOfficialRet = true;
            }
          }
          if (ledgerTextByUrl.has(normUrl)) {
            combinedLedgerText += `\n${ledgerTextByUrl.get(normUrl)}`;
          }
          if (!urlRetrieved && !discoveryUrls.has(normUrl)) {
            unretrievedUrlsFound.push(candidateUrl);
          }
        }
      }

      if (!isFallbackSrcRow) {
        if (
          !isPlaceholderUrl(officialUrlVal) &&
          classifyScholarshipSourceUrl(officialUrlVal) === "secondary_aggregator"
        ) {
          secondaryLabeledOfficialFindings.push(
            `${sName || `Sources row ${r}`} (secondary URL in Official Application URL: ${officialUrlVal})`
          );
        } else if (
          !isPlaceholderUrl(urlVal) &&
          classifyScholarshipSourceUrl(urlVal) === "secondary_aggregator" &&
          isPlaceholderUrl(officialUrlVal) &&
          (srcClassVal.includes("official") ||
            srcClassVal.includes("provider description") ||
            vStatus.includes("primary source") ||
            vStatus.includes("official source"))
        ) {
          secondaryLabeledOfficialFindings.push(
            `${sName || `Sources row ${r}`} (secondary aggregator labeled as official/primary)`
          );
        }
      }

      if (!isFallbackSrcRow && (sName || !isPlaceholderUrl(urlVal))) {
        realSourceRowsCount += 1;
        const hasValidExcerpt =
          excerptVal.length > 0 &&
          !/^(?:n\/a|none|missing|no supporting excerpt|not retrieved)$/i.test(excerptVal);
        const isAcceptedSourceStatus =
          vStatus.length > 0 &&
          !vStatus.startsWith("unverified") &&
          !vStatus.startsWith("contradicted") &&
          !vStatus.startsWith("requires review") &&
          vStatus !== "requires_review";
        if (
          hasValidExcerpt &&
          (inRetrieved || !requirePrimaryWebpageRead) &&
          isAcceptedSourceStatus
        ) {
          sourceRowsWithEvidenceCount += 1;
        }
        const primaryUrlClass = !isPlaceholderUrl(urlVal)
          ? classifyScholarshipSourceUrl(urlVal)
          : "unknown";
        const rowIsSecondaryOrUnverified =
          !hasOfficialRet &&
          (primaryUrlClass === "secondary_aggregator" ||
            srcClassVal.includes("secondary") ||
            srcClassVal.includes("aggregator") ||
            vStatus.startsWith("unverified") ||
            vStatus.startsWith("retrieved secondary source"));

        if (sName) {
          const normName = normalizeHeader(sName);
          const prev = sourceRowsByScholarship.get(normName) ?? {
            hasRetrievedPrimary: false,
            hasOfficialRetrieved: false,
            hasSecondaryOrUnverified: false,
            hasExcerpt: false,
            evidenceText: "",
          };
          sourceRowsByScholarship.set(normName, {
            hasRetrievedPrimary: prev.hasRetrievedPrimary || inRetrieved,
            hasOfficialRetrieved: prev.hasOfficialRetrieved || hasOfficialRet,
            hasSecondaryOrUnverified:
              prev.hasSecondaryOrUnverified || rowIsSecondaryOrUnverified,
            hasExcerpt: prev.hasExcerpt || hasValidExcerpt,
            evidenceText: `${prev.evidenceText}\n${combinedLedgerText}`.trim(),
          });
        }
      }
    }
  }

  // 2. Inspect Scholarship Shortlist rows (excluding Legend/Notes rows) and cross-check Rank Legend
  const shortlistAssessmentByScholarship = new Map<
    string,
    { overallElig: string; rowVerifyStatus: string; hasSecondarySource: boolean }
  >();
  let hasNumericRankRow = false;
  let hasRelevanceRankLegend = false;

  if (shortlistSheet) {
    for (let r = 1; r <= shortlistSheet.rowCount; r += 1) {
      shortlistSheet.getRow(r).eachCell((cell) => {
        const text = cellToString(cell.value);
        if (
          /\brelevance\s*rank\b/i.test(text) &&
          /\bnot\s+(?:a\s+)?(?:probability|eligibility|guaranteed|availability)|sorting\s+and\s+research[- ]prioritization/i.test(
            text
          )
        ) {
          hasRelevanceRankLegend = true;
        }
      });
    }

    const headerCells: string[] = [];
    shortlistSheet.getRow(1).eachCell((c) => headerCells.push(cellToString(c.value)));
    const officialUrlColIdx = headerCells.findIndex((h) => {
      const n = normalizeHeader(h);
      return n === "official application url" || n === "official url";
    });
    const researchUrlColIdx = headerCells.findIndex((h, idx) => {
      if (idx === officialUrlColIdx) return false;
      const n = normalizeHeader(h);
      return n === "research source url" || n === "source url";
    });
    const fallbackUrlColIdx =
      officialUrlColIdx >= 0
        ? officialUrlColIdx
        : researchUrlColIdx >= 0
          ? researchUrlColIdx
          : headerCells.findIndex((h) => normalizeHeader(h).includes("url"));
    const sourceClassColIdx = headerCells.findIndex((h) =>
      normalizeHeader(h).includes("source classification")
    );
    const nameColIdx = headerCells.findIndex((h) =>
      normalizeHeader(h).includes("scholarship name")
    );
    const deadlineDateColIdx = headerCells.findIndex(
      (h) => normalizeHeader(h) === "application deadline"
    );
    const deadlineStatusColIdx = headerCells.findIndex((h) => {
      const n = normalizeHeader(h);
      return n === "application availability" || n === "deadline status";
    });
    const overallEligColIdx = headerCells.findIndex((h) => {
      const n = normalizeHeader(h);
      return n === "eligibility assessment" || n === "overall eligibility";
    });
    const relevanceRankColIdx = headerCells.findIndex((h) => {
      const n = normalizeHeader(h);
      return n.includes("relevance rank") || n.includes("match score");
    });
    const verificationStatusColIdx = headerCells.findIndex((h) => {
      const n = normalizeHeader(h);
      return n === "evidence status" || n === "verification status";
    });
    const unresolvedCondColIdx = headerCells.findIndex((h) => {
      const n = normalizeHeader(h);
      return n.includes("missing") || n.includes("unresolved");
    });

    if (shortlistSheet.rowCount < 2) {
      issues.push({
        code: "SCHOLARSHIP_EMPTY_SHORTLIST",
        severity: "error",
        message: "Scholarship Shortlist worksheet has no data rows.",
        targetId: latestWorkbookArtifact.id,
      });
    } else {
      for (let r = 2; r <= shortlistSheet.rowCount; r += 1) {
        const row = shortlistSheet.getRow(r);
        const nameVal = nameColIdx >= 0 ? cellToString(row.getCell(nameColIdx + 1).value) : "";
        if (!nameVal) continue;

        if (/^(?:legend\b|note\b|notes\b|summary\b|disclaimer\b)/i.test(nameVal)) {
          continue;
        }
        inspectedShortlistRows += 1;

        const isExplicitNoMatchRow =
          /\bno qualifying/i.test(nameVal) || nameVal === "N/A";
        if (!isExplicitNoMatchRow) {
          realScholarshipRowsCount += 1;
          const normName = normalizeHeader(nameVal);
          distinctScholarshipNames.add(normName);

          const officialUrlVal =
            officialUrlColIdx >= 0
              ? cellToString(row.getCell(officialUrlColIdx + 1).value)
              : fallbackUrlColIdx >= 0 && fallbackUrlColIdx !== researchUrlColIdx
                ? cellToString(row.getCell(fallbackUrlColIdx + 1).value)
                : "";
          const researchUrlVal =
            researchUrlColIdx >= 0
              ? cellToString(row.getCell(researchUrlColIdx + 1).value)
              : "";
          const sourceClassVal =
            sourceClassColIdx >= 0
              ? cellToString(row.getCell(sourceClassColIdx + 1).value).toLowerCase()
              : "";
          const rowVerifyStatus =
            verificationStatusColIdx >= 0
              ? cellToString(row.getCell(verificationStatusColIdx + 1).value).toLowerCase()
              : "";
          const unresolvedCondVal =
            unresolvedCondColIdx >= 0
              ? cellToString(row.getCell(unresolvedCondColIdx + 1).value)
              : "";

          let rowUrlInRetrieved = false;
          for (const candidateUrl of [officialUrlVal, researchUrlVal]) {
            if (!isPlaceholderUrl(candidateUrl)) {
              const normUrl = canonicalizeUrlSetEntry(candidateUrl);
              const inRetrieved = retrievedPrimaryUrls.has(normUrl);
              const inDiscovery = discoveryUrls.has(normUrl);
              if (inRetrieved) {
                rowUrlInRetrieved = true;
              }
              if (!inRetrieved && !inDiscovery) {
                unretrievedUrlsFound.push(candidateUrl);
              }
            }
          }

          if (
            !isPlaceholderUrl(officialUrlVal) &&
            classifyScholarshipSourceUrl(officialUrlVal) === "secondary_aggregator"
          ) {
            secondaryLabeledOfficialFindings.push(
              `${nameVal} (secondary URL placed in Official Application URL: ${officialUrlVal})`
            );
          } else {
            const citedUrl = !isPlaceholderUrl(officialUrlVal)
              ? officialUrlVal
              : researchUrlVal;
            if (
              !isPlaceholderUrl(citedUrl) &&
              classifyScholarshipSourceUrl(citedUrl) === "secondary_aggregator" &&
              isPlaceholderUrl(officialUrlVal) &&
              (sourceClassVal.includes("official") ||
                sourceClassVal.includes("provider description") ||
                rowVerifyStatus.includes("primary source") ||
                rowVerifyStatus.includes("official source"))
            ) {
              secondaryLabeledOfficialFindings.push(
                `${nameVal} (secondary aggregator labeled as official/primary)`
              );
            }
          }

          if (relevanceRankColIdx >= 0) {
            const rankVal = cellToString(row.getCell(relevanceRankColIdx + 1).value);
            if (/%/.test(rankVal)) {
              inventedPercentageFindings.push(`${nameVal} ("${rankVal}")`);
            } else if (/^\d+(?:\.\d+)?$/.test(rankVal)) {
              hasNumericRankRow = true;
            }
          }

          const srcMeta = sourceRowsByScholarship.get(normName);
          const hasPrimaryEvidence =
            rowUrlInRetrieved || Boolean(srcMeta?.hasRetrievedPrimary);

          const deadlineStatus =
            deadlineStatusColIdx >= 0
              ? cellToString(row.getCell(deadlineStatusColIdx + 1).value).toLowerCase()
              : "";
          const deadlineDateVal =
            deadlineDateColIdx >= 0
              ? cellToString(row.getCell(deadlineDateColIdx + 1).value)
              : "";
          const overallElig =
            overallEligColIdx >= 0
              ? cellToString(row.getCell(overallEligColIdx + 1).value).toLowerCase()
              : "";

          const rowHasSecondaryOrUnverified =
            Boolean(srcMeta?.hasSecondaryOrUnverified) ||
            sourceClassVal.includes("secondary") ||
            sourceClassVal.includes("aggregator") ||
            rowVerifyStatus.startsWith("unverified") ||
            rowVerifyStatus.startsWith("retrieved secondary source");

          shortlistAssessmentByScholarship.set(normName, {
            overallElig,
            rowVerifyStatus,
            hasSecondarySource: rowHasSecondaryOrUnverified,
          });

          if (
            overallElig === "eligible" &&
            (rowHasSecondaryOrUnverified ||
              /\b(?:income|unknown|unverified|confirm)\b/i.test(unresolvedCondVal))
          ) {
            issues.push({
              code: "SCHOLARSHIP_ELIGIBILITY_CONFLICT",
              severity: "error",
              message: `Scholarship "${nameVal}" claims confirmed "Eligible" despite unverified/secondary evidence or missing conditions.`,
              targetId: latestWorkbookArtifact.id,
            });
          }

          const isRecommendedSuitable =
            overallElig === "eligible" ||
            overallElig === "potentially_eligible" ||
            overallElig === "potentially eligible";
          const isOpenDeadline =
            (deadlineStatus === "open" || deadlineStatus === "open (verified)") &&
            !/\b(?:unknown|requires[_ ]review|expired|closed|tbd)\b/i.test(
              deadlineDateVal
            );
          const isVerifiedRow =
            rowVerifyStatus === "verified" ||
            rowVerifyStatus.startsWith("verified official source") ||
            rowVerifyStatus.startsWith("verified (official") ||
            rowVerifyStatus === "partially_verified" ||
            rowVerifyStatus.startsWith("partially verified") ||
            rowVerifyStatus.startsWith("retrieved secondary source");

          if (
            requirePrimaryWebpageRead &&
            !hasPrimaryEvidence &&
            (isRecommendedSuitable || isVerifiedRow)
          ) {
            snippetOnlyRecommendedNames.push(nameVal);
          }

          if (
            isOpenDeadline &&
            isRecommendedSuitable &&
            isVerifiedRow &&
            (!requirePrimaryWebpageRead || hasPrimaryEvidence)
          ) {
            verifiedOpenSuitableNames.add(normName);
          }
        }
      }
    }
  }

  if (realScholarshipRowsCount > 0 && hasNumericRankRow && !hasRelevanceRankLegend) {
    issues.push({
      code: "SCHOLARSHIP_WORKBOOK_MISSING_RANK_EXPLANATION",
      severity: "error",
      message:
        "Scholarship Shortlist contains Relevance Rank (0-100) values without a sorting-only explanation note clarifying it is not eligibility or award likelihood.",
      targetId: latestWorkbookArtifact.id,
    });
  }

  // 3. Inspect Eligibility Analysis sheet for populated dimensions + R2-02 / R2-05 correctness
  let realEligibilityRowsCount = 0;
  let populatedEligibilityRowsCount = 0;

  if (eligibilitySheet && eligibilitySheet.rowCount >= 2) {
    const eligHeaders: string[] = [];
    eligibilitySheet.getRow(1).eachCell((c) => eligHeaders.push(cellToString(c.value)));
    const eligNameIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("scholarship name")
    );
    const eduFitIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("education level fit")
    );
    const scoreFitIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("academic score fit")
    );
    const finFitIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("financial need fit")
    );
    const missingCriteriaIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("missing")
    );
    const reasonsIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("key matching")
    );
    const disqualIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("disqualifying")
    );
    const fitColIndices = eligHeaders
      .map((h, i) => (normalizeHeader(h).includes("fit") ? i : -1))
      .filter((i) => i >= 0);

    const profileIsSchool =
      !studentProfile ||
      studentProfile.educationLevel === "higher_secondary" ||
      studentProfile.educationLevel === "high_school" ||
      studentProfile.educationLevel === "middle_school" ||
      /\b(?:class\s*1[012]|11th|12th|high\s*school)\b/i.test(
        studentProfile.academicYearOrClass ?? ""
      );
    const profileScoreScale = studentProfile?.academicScore?.scale ?? "percentage";

    for (let r = 2; r <= eligibilitySheet.rowCount; r += 1) {
      const row = eligibilitySheet.getRow(r);
      const eName = eligNameIdx >= 0 ? cellToString(row.getCell(eligNameIdx + 1).value) : "";
      if (!eName) continue;
      if (/^(?:legend\b|note\b|notes\b)/i.test(eName)) continue;
      const isPlaceholderElig = /\bno qualifying/i.test(eName) || eName === "N/A";
      if (isPlaceholderElig) continue;
      realEligibilityRowsCount += 1;

      const populatedFits = fitColIndices.filter((colIdx) => {
        const val = cellToString(row.getCell(colIdx + 1).value);
        return val.length > 0 && !/^(?:n\/a|none|missing)$/i.test(val);
      }).length;

      if (populatedFits >= 2) {
        populatedEligibilityRowsCount += 1;
      }

      const normEName = normalizeHeader(eName);
      const srcMeta = sourceRowsByScholarship.get(normEName);
      const shortlistMeta = shortlistAssessmentByScholarship.get(normEName);
      const isSecondaryOrUnverified =
        Boolean(srcMeta?.hasSecondaryOrUnverified) ||
        Boolean(shortlistMeta?.hasSecondarySource);

      const eduFitVal = eduFitIdx >= 0 ? cellToString(row.getCell(eduFitIdx + 1).value) : "";
      const scoreFitVal = scoreFitIdx >= 0 ? cellToString(row.getCell(scoreFitIdx + 1).value) : "";
      const finFitVal = finFitIdx >= 0 ? cellToString(row.getCell(finFitIdx + 1).value) : "";
      const missingVal = missingCriteriaIdx >= 0 ? cellToString(row.getCell(missingCriteriaIdx + 1).value) : "";
      const matchingVal = reasonsIdx >= 0 ? cellToString(row.getCell(reasonsIdx + 1).value) : "";
      const disqualVal = disqualIdx >= 0 ? cellToString(row.getCell(disqualIdx + 1).value) : "";

      const relatedEvidenceText = srcMeta?.evidenceText ?? "";

      // R2-05: Unverified secondary-only row asserting unqualified Fit/Satisfied
      const claimsUnqualifiedFit = fitColIndices.some((idx) => {
        const v = cellToString(row.getCell(idx + 1).value);
        return (
          /^(?:fit\b|matched\b|satisfied\b|yes\b)/i.test(v) &&
          !/\b(?:unverified|secondary|requires?\s+review|unconfirmed)\b/i.test(v)
        );
      });
      if (isSecondaryOrUnverified && claimsUnqualifiedFit) {
        issues.push({
          code: "SCHOLARSHIP_UNVERIFIED_ELIGIBILITY_CLAIM",
          severity: "error",
          message: `Eligibility Analysis for "${eName}" asserts confirmed Fit/Satisfied based on unverified or secondary-only source evidence.`,
          targetId: latestWorkbookArtifact.id,
        });
      }

      // R2-02: School student marked Fit when evidence requires post-secondary diploma/degree admission
      const assertsSchoolFit =
        /^(?:fit|matched|satisfied)/i.test(eduFitVal) &&
        /\b(?:class\s*11|higher\s*secondary|school)/i.test(`${eduFitVal} ${matchingVal}`);
      const evidenceRequiresPostSecondary =
        /\b(?:admitted\s+to\s+(?:first[- ]year\s+)?(?:diploma|degree|engineering|medical|mbbs|bds|undergraduate)|diploma\s*(?:and|\/|or)\s*degree\s+courses?|after\s+(?:class\s*12|12th|hsc)|graduation,\s*engineering)\b/i.test(
          relatedEvidenceText
        );
      const evidenceExplicitlyCoversClass11 = /\bclass\s*11\b|\bstandard\s*11\b/i.test(
        relatedEvidenceText
      ) && !evidenceRequiresPostSecondary;
      if (
        profileIsSchool &&
        assertsSchoolFit &&
        evidenceRequiresPostSecondary &&
        !evidenceExplicitlyCoversClass11
      ) {
        issues.push({
          code: "SCHOLARSHIP_EDUCATION_ADMISSION_MISMATCH",
          severity: "error",
          message: `Eligibility Analysis for "${eName}" marks Education Level Fit ("${eduFitVal}") for a school student despite post-secondary diploma/degree admission requirements in retrieved evidence.`,
          targetId: latestWorkbookArtifact.id,
        });
      }

      // R2-02: Percentile vs percentage scale confusion
      const assertsScoreMatch = /^(?:fit|matched|satisfied)/i.test(scoreFitVal);
      if (
        assertsScoreMatch &&
        profileScoreScale === "percentage" &&
        /\bpercentile\b/i.test(relatedEvidenceText) &&
        !/\brequires?\s+review|scale\s+mismatch|percentile\s+vs\s+percentage\b/i.test(
          scoreFitVal
        )
      ) {
        issues.push({
          code: "SCHOLARSHIP_PERCENTILE_VS_PERCENTAGE_CONFUSION",
          severity: "error",
          message: `Eligibility Analysis for "${eName}" treats a percentage score as satisfying a percentile requirement ("${scoreFitVal}").`,
          targetId: latestWorkbookArtifact.id,
        });
      }

      // R2-05: Missing household income marked as Fit/Satisfied
      if (
        /^(?:fit|matched|satisfied|yes)\b/i.test(finFitVal) &&
        (studentProfile?.householdIncome == null || /\bincome\b/i.test(missingVal))
      ) {
        issues.push({
          code: "SCHOLARSHIP_FINANCIAL_CONFLICT",
          severity: "error",
          message: `Eligibility Analysis for "${eName}" marks Financial Need Fit despite missing/unknown household income.`,
          targetId: latestWorkbookArtifact.id,
        });
      }

      // R2-05: Unverified demographic/gender condition ignored in eligibility sheet
      const demoMatch = relatedEvidenceText.match(
        /\b(?:only\s+for\s+(?:girl|girls|female|women|sc|st|obc|minority|ews)|for\s+(?:girl|girls|female)\s+students?|girl\s+students?\s+only)\b/i
      );
      if (demoMatch) {
        const combinedEligNotes = `${missingVal} ${disqualVal} ${finFitVal} ${eduFitVal}`.toLowerCase();
        if (!/\b(?:girl|female|women|gender|demographic|category|sc|st|obc|minority|ews)\b/.test(combinedEligNotes)) {
          issues.push({
            code: "SCHOLARSHIP_UNVERIFIED_DEMOGRAPHIC_CONDITION",
            severity: "error",
            message: `Eligibility Analysis for "${eName}" omits demographic condition ("${demoMatch[0]}") from Missing / Unknown Criteria or review notes.`,
            targetId: latestWorkbookArtifact.id,
          });
        }
      }
    }
  }

  if (secondaryLabeledOfficialFindings.length > 0) {
    issues.push({
      code: "SCHOLARSHIP_SECONDARY_LABELED_OFFICIAL",
      severity: "error",
      message: `Workbook mislabels secondary aggregator listings as official primary sources: ${Array.from(new Set(secondaryLabeledOfficialFindings)).join(", ")}.`,
      targetId: latestWorkbookArtifact.id,
    });
  }

  if (inventedPercentageFindings.length > 0) {
    issues.push({
      code: "SCHOLARSHIP_INVENTED_PERCENTAGE_SCORE",
      severity: "error",
      message: `Workbook uses a percentage match score (${Array.from(new Set(inventedPercentageFindings)).join(", ")}) instead of a deterministic 0-100 relevance rank.`,
      targetId: latestWorkbookArtifact.id,
    });
  }

  if (
    requirePrimaryWebpageRead &&
    realScholarshipRowsCount > 0 &&
    retrievedPrimaryUrls.size === 0
  ) {
    issues.push({
      code: "SCHOLARSHIP_NO_PRIMARY_WEBPAGE_READ",
      severity: "error",
      message:
        "Shortlist cites scholarships without any retrieved primary webpage (read_webpage) evidence for this run.",
      targetId: latestWorkbookArtifact.id,
    });
  }

  if (snippetOnlyRecommendedNames.length > 0) {
    issues.push({
      code: "SCHOLARSHIP_UNRETRIEVED_PRIMARY_SOURCE",
      severity: "error",
      message: `Recommended scholarship(s) cite search snippets only without primary read_webpage extraction: ${snippetOnlyRecommendedNames.join(", ")}.`,
      targetId: latestWorkbookArtifact.id,
    });
  }

  if (realScholarshipRowsCount > 0) {
    if (
      eligibilitySheet &&
      (realEligibilityRowsCount === 0 || populatedEligibilityRowsCount === 0)
    ) {
      issues.push({
        code: "SCHOLARSHIP_MISSING_ELIGIBILITY_ANALYSIS",
        severity: "error",
        message:
          "Eligibility Analysis worksheet lacks populated student-fit assessments for shortlisted scholarships.",
        targetId: latestWorkbookArtifact.id,
      });
    }

    if (
      sourcesSheet &&
      (realSourceRowsCount === 0 || sourceRowsWithEvidenceCount === 0)
    ) {
      issues.push({
        code: "SCHOLARSHIP_MISSING_SOURCE_EVIDENCE",
        severity: "error",
        message:
          "Sources & Verification worksheet lacks verified source evidence and supporting excerpts for shortlisted scholarships.",
        targetId: latestWorkbookArtifact.id,
      });
    }
  }

  if (verifiedFindings) {
    const expected = buildScholarshipWorkbookInput({ findings: verifiedFindings });
    for (const sheet of expected.sheets) {
      const actual = workbook.getWorksheet(sheet.name);
      const differs = !actual || sheet.rows.some((row, index) => row.some((value, col) =>
        // Retrieval timestamps are provenance metadata, not eligibility claims.
        !(sheet.name === "Sources & Verification" && col === 4) &&
        cellToString(actual.getRow(index + 2).getCell(col + 1).value) !== cellToString(value)
      ));
      if (differs) issues.push({ code: "SCHOLARSHIP_EVALUATED_CONTENT_MISMATCH", severity: "error",
        message: `${sheet.name} contradicts the trusted evaluated scholarship findings.`, targetId: latestWorkbookArtifact.id });
    }
    for (const finding of verifiedFindings) {
      if (finding.source.verificationStatus === "contradicted") {
        issues.push({
          code: "SCHOLARSHIP_FINDING_CONTRADICTED",
          severity: "error",
          message: `Scholarship "${finding.extracted.name}" contains contradicted source verification.`,
        });
      }
    }
  }

  const dedupedBadUrls = Array.from(new Set(unretrievedUrlsFound));
  if (dedupedBadUrls.length > 0) {
    issues.push({
      code: "SCHOLARSHIP_UNRETRIEVED_URLS",
      severity: "error",
      message: `Workbook references URL(s) not present in retrieved run evidence: ${dedupedBadUrls.join(", ")}.`,
      targetId: latestWorkbookArtifact.id,
    });
  }

  const verifiedOpenSuitableCount = verifiedOpenSuitableNames.size;
  const distinctDiscoveredCount = distinctScholarshipNames.size;
  const unresolvedRequirements: string[] = [];

  if (
    objectiveReqs.minVerifiedOpenRequired > 0 &&
    verifiedOpenSuitableCount < objectiveReqs.minVerifiedOpenRequired
  ) {
    if (realScholarshipRowsCount > 0 && verifiedOpenSuitableCount === 0) {
      const msg = `Objective requires ${objectiveReqs.minVerifiedOpenRequired} verified currently open suitable scholarship(s), but discovered rows have unverified, closed, or requires_review deadlines (verifiedOpen=${verifiedOpenSuitableCount}, discovered=${distinctDiscoveredCount}).`;
      unresolvedRequirements.push(msg);
      issues.push({
        code: "SCHOLARSHIP_OPEN_DEADLINE_UNVERIFIED",
        severity: "error",
        message: msg,
        targetId: latestWorkbookArtifact.id,
      });
    } else {
      const msg = `Objective requested ${objectiveReqs.minVerifiedOpenRequired} verified currently open suitable scholarship(s), but only ${verifiedOpenSuitableCount} verified open suitable opportunity(ies) were confirmed.`;
      unresolvedRequirements.push(msg);
      issues.push({
        code: "SCHOLARSHIP_INSUFFICIENT_OPEN_MATCHES",
        severity: "error",
        message: msg,
        targetId: latestWorkbookArtifact.id,
      });
    }
  }

  for (const iss of issues) {
    if (
      iss.severity === "error" &&
      iss.code !== "SCHOLARSHIP_OPEN_DEADLINE_UNVERIFIED" &&
      iss.code !== "SCHOLARSHIP_INSUFFICIENT_OPEN_MATCHES"
    ) {
      unresolvedRequirements.push(iss.message);
    }
  }

  const hasErrors = issues.some((i) => i.severity === "error");
  const hasWarnings = issues.some((i) => i.severity === "warning");

  const status: VerificationStatus = hasErrors
    ? "unverified"
    : hasWarnings
      ? "partially_verified"
      : "verified";

  events.push(
    buildRunEvent(
      "artifact_verified",
      `Verified scholarship workbook (${inspectedSheetNames.length} worksheets, ${inspectedShortlistRows} shortlist row(s), verifiedOpen=${verifiedOpenSuitableCount}, status=${status}).`,
      {
        artifactId: latestWorkbookArtifact.id,
        inspectedSheetNames,
        inspectedShortlistRows,
        verifiedOpenSuitableCount,
        distinctDiscoveredCount,
        requestedCount: objectiveReqs.requestedCount,
        unretrievedUrlsCount: dedupedBadUrls.length,
        status,
      }
    )
  );

  const onlyCountOrOpenMismatch =
    hasErrors &&
    issues
      .filter((i) => i.severity === "error")
      .every(
        (i) =>
          i.code === "SCHOLARSHIP_OPEN_DEADLINE_UNVERIFIED" ||
          i.code === "SCHOLARSHIP_INSUFFICIENT_OPEN_MATCHES"
      );

  return {
    passed: !hasErrors,
    status,
    issues,
    events,
    inspectedSheetNames,
    inspectedShortlistRows,
    unretrievedUrlsFound: dedupedBadUrls,
    formulaInjectionSafe,
    requestedCount: objectiveReqs.requestedCount,
    requiresVerifiedOpen: objectiveReqs.requiresVerifiedOpen,
    verifiedOpenSuitableCount,
    distinctDiscoveredCount,
    unresolvedRequirements,
    suggestedAdaptationHint: !hasErrors
      ? undefined
      : onlyCountOrOpenMismatch
        ? `Continue bounded web_search and read_webpage across additional official portals to confirm ${objectiveReqs.minVerifiedOpenRequired} verified currently open suitable scholarship(s), or clearly mark unresolved gaps without fabricating deadlines.`
        : `Regenerate ${latestWorkbookArtifact.file_name} containing all 3 worksheets (${SCHOLARSHIP_WORKBOOK_SHEETS.join(", ")}), complete Eligibility Analysis and Sources & Verification evidence from read_webpage, and cite ONLY verified URLs.`,
  };
}
