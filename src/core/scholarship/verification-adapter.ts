import ExcelJS from "exceljs";
import {
  SCHOLARSHIP_WORKBOOK_SHEETS,
  type VerifiedScholarshipFinding,
} from "@/core/scholarship/schemas";
import type { PendingRunEvent } from "@/core/telemetry/events";
import { buildRunEvent } from "@/core/telemetry/events";
import { buildEvidenceLedger } from "@/core/verification/evidence-ledger";
import type {
  VerificationIssue,
  VerificationStatus,
} from "@/core/verification/schemas";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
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

  // 1. Inspect Sources & Verification sheet first so shortlist verification can cross-check retrieved URLs/excerpts
  const sourceRowsByScholarship = new Map<
    string,
    { hasRetrievedPrimary: boolean; hasExcerpt: boolean }
  >();
  let realSourceRowsCount = 0;
  let sourceRowsWithEvidenceCount = 0;

  if (sourcesSheet && sourcesSheet.rowCount >= 2) {
    const srcHeaders: string[] = [];
    sourcesSheet.getRow(1).eachCell((c) => srcHeaders.push(cellToString(c.value)));
    const srcNameIdx = srcHeaders.findIndex((h) =>
      normalizeHeader(h).includes("scholarship name")
    );
    const srcUrlIdx = srcHeaders.findIndex(
      (h) => normalizeHeader(h).includes("source url") || normalizeHeader(h).includes("url")
    );
    const srcStatusIdx = srcHeaders.findIndex((h) =>
      normalizeHeader(h).includes("verification status")
    );
    const srcExcerptIdx = srcHeaders.findIndex((h) =>
      normalizeHeader(h).includes("supporting excerpt")
    );

    for (let r = 2; r <= sourcesSheet.rowCount; r += 1) {
      const row = sourcesSheet.getRow(r);
      const sName = srcNameIdx >= 0 ? cellToString(row.getCell(srcNameIdx + 1).value) : "";
      const urlVal = srcUrlIdx >= 0 ? cellToString(row.getCell(srcUrlIdx + 1).value) : "";
      const vStatus =
        srcStatusIdx >= 0 ? cellToString(row.getCell(srcStatusIdx + 1).value).toLowerCase() : "";
      const excerptVal =
        srcExcerptIdx >= 0 ? cellToString(row.getCell(srcExcerptIdx + 1).value) : "";

      const isFallbackSrcRow =
        !sName && !urlVal
          ? true
          : /\bno qualifying|\bchecked candidate source/i.test(sName) || urlVal === "N/A";

      let inRetrieved = false;
      if (urlVal && urlVal !== "N/A") {
        const normUrl = canonicalizeUrlSetEntry(urlVal);
        inRetrieved = retrievedPrimaryUrls.has(normUrl);
        if (!inRetrieved && !discoveryUrls.has(normUrl)) {
          unretrievedUrlsFound.push(urlVal);
        }
      }

      if (!isFallbackSrcRow && (sName || urlVal)) {
        realSourceRowsCount += 1;
        const hasValidExcerpt =
          excerptVal.length > 0 &&
          !/^(?:n\/a|none|missing|no supporting excerpt|not retrieved)$/i.test(excerptVal);
        if (hasValidExcerpt && (inRetrieved || !requirePrimaryWebpageRead) && vStatus !== "unverified") {
          sourceRowsWithEvidenceCount += 1;
        }
        if (sName) {
          const normName = normalizeHeader(sName);
          const prev = sourceRowsByScholarship.get(normName) ?? {
            hasRetrievedPrimary: false,
            hasExcerpt: false,
          };
          sourceRowsByScholarship.set(normName, {
            hasRetrievedPrimary: prev.hasRetrievedPrimary || inRetrieved,
            hasExcerpt: prev.hasExcerpt || hasValidExcerpt,
          });
        }
      }
    }
  }

  // 2. Inspect Eligibility Analysis sheet for populated eligibility dimensions
  let realEligibilityRowsCount = 0;
  let populatedEligibilityRowsCount = 0;

  if (eligibilitySheet && eligibilitySheet.rowCount >= 2) {
    const eligHeaders: string[] = [];
    eligibilitySheet.getRow(1).eachCell((c) => eligHeaders.push(cellToString(c.value)));
    const eligNameIdx = eligHeaders.findIndex((h) =>
      normalizeHeader(h).includes("scholarship name")
    );
    const fitColIndices = eligHeaders
      .map((h, i) => (normalizeHeader(h).includes("fit") ? i : -1))
      .filter((i) => i >= 0);

    for (let r = 2; r <= eligibilitySheet.rowCount; r += 1) {
      const row = eligibilitySheet.getRow(r);
      const eName = eligNameIdx >= 0 ? cellToString(row.getCell(eligNameIdx + 1).value) : "";
      if (!eName) continue;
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
    }
  }

  // 3. Inspect Scholarship Shortlist rows for evidence URLs, deadlines, eligibility, and verification status
  if (shortlistSheet) {
    const headerCells: string[] = [];
    shortlistSheet.getRow(1).eachCell((c) => headerCells.push(cellToString(c.value)));
    const urlColIdx = headerCells.findIndex(
      (h) =>
        normalizeHeader(h).includes("official url") ||
        normalizeHeader(h).includes("url")
    );
    const nameColIdx = headerCells.findIndex(
      (h) => normalizeHeader(h).includes("scholarship name")
    );
    const deadlineDateColIdx = headerCells.findIndex(
      (h) => normalizeHeader(h) === "application deadline"
    );
    const deadlineStatusColIdx = headerCells.findIndex(
      (h) => normalizeHeader(h) === "deadline status"
    );
    const overallEligColIdx = headerCells.findIndex(
      (h) => normalizeHeader(h) === "overall eligibility"
    );
    const verificationStatusColIdx = headerCells.findIndex(
      (h) => normalizeHeader(h) === "verification status"
    );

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
        inspectedShortlistRows += 1;

        const isExplicitNoMatchRow =
          /\bno qualifying/i.test(nameVal) || nameVal === "N/A";
        if (!isExplicitNoMatchRow) {
          realScholarshipRowsCount += 1;
          const normName = normalizeHeader(nameVal);
          distinctScholarshipNames.add(normName);

          let rowUrlInRetrieved = false;
          if (urlColIdx >= 0) {
            const urlVal = cellToString(row.getCell(urlColIdx + 1).value);
            if (urlVal && urlVal !== "N/A") {
              const normUrl = canonicalizeUrlSetEntry(urlVal);
              const inRetrieved = retrievedPrimaryUrls.has(normUrl);
              const inDiscovery = discoveryUrls.has(normUrl);
              rowUrlInRetrieved = inRetrieved;
              if (!inRetrieved && !inDiscovery) {
                unretrievedUrlsFound.push(urlVal);
              }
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
          const rowVerifyStatus =
            verificationStatusColIdx >= 0
              ? cellToString(row.getCell(verificationStatusColIdx + 1).value).toLowerCase()
              : "";

          const isRecommendedSuitable =
            overallElig === "eligible" || overallElig === "potentially_eligible";
          const isOpenDeadline =
            deadlineStatus === "open" &&
            !/\b(?:unknown|requires[_ ]review|expired|closed|tbd)\b/i.test(
              deadlineDateVal
            );
          const isVerifiedRow =
            rowVerifyStatus === "verified" || rowVerifyStatus === "partially_verified";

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
