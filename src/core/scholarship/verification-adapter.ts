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

export interface ScholarshipDeliverableVerificationResult {
  passed: boolean;
  status: VerificationStatus;
  issues: VerificationIssue[];
  events: PendingRunEvent[];
  inspectedSheetNames: string[];
  inspectedShortlistRows: number;
  unretrievedUrlsFound: string[];
  formulaInjectionSafe: boolean;
  suggestedAdaptationHint?: string;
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
}): Promise<ScholarshipDeliverableVerificationResult> {
  const {
    ownerId,
    runId,
    artifacts,
    artifactStorage,
    evidence,
    requirePrimaryWebpageRead = true,
    verifiedFindings,
  } = params;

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
  const sourcesSheet = workbook.worksheets.find(
    (ws) => normalizeHeader(ws.name) === normalizeHeader(SCHOLARSHIP_WORKBOOK_SHEETS[2])
  );

  let inspectedShortlistRows = 0;
  let realScholarshipRowsCount = 0;
  const unretrievedUrlsFound: string[] = [];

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
        }
        if (!isExplicitNoMatchRow && urlColIdx >= 0) {
          const urlVal = cellToString(row.getCell(urlColIdx + 1).value);
          if (urlVal && urlVal !== "N/A") {
            const normUrl = canonicalizeUrlSetEntry(urlVal);
            const inRetrieved = retrievedPrimaryUrls.has(normUrl);
            const inDiscovery = discoveryUrls.has(normUrl);
            if (!inRetrieved && !inDiscovery) {
              unretrievedUrlsFound.push(urlVal);
            }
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

  if (sourcesSheet && sourcesSheet.rowCount >= 2) {
    const srcHeaders: string[] = [];
    sourcesSheet.getRow(1).eachCell((c) => srcHeaders.push(cellToString(c.value)));
    const srcUrlIdx = srcHeaders.findIndex(
      (h) => normalizeHeader(h).includes("source url") || normalizeHeader(h).includes("url")
    );
    if (srcUrlIdx >= 0) {
      for (let r = 2; r <= sourcesSheet.rowCount; r += 1) {
        const val = cellToString(sourcesSheet.getRow(r).getCell(srcUrlIdx + 1).value);
        if (val && val !== "N/A") {
          const normUrl = canonicalizeUrlSetEntry(val);
          if (!retrievedPrimaryUrls.has(normUrl) && !discoveryUrls.has(normUrl)) {
            unretrievedUrlsFound.push(val);
          }
        }
      }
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
      `Verified scholarship workbook (${inspectedSheetNames.length} worksheets, ${inspectedShortlistRows} shortlist row(s), status=${status}).`,
      {
        artifactId: latestWorkbookArtifact.id,
        inspectedSheetNames,
        inspectedShortlistRows,
        unretrievedUrlsCount: dedupedBadUrls.length,
        status,
      }
    )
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
    suggestedAdaptationHint: hasErrors
      ? `Regenerate ${latestWorkbookArtifact.file_name} containing all 3 worksheets (${SCHOLARSHIP_WORKBOOK_SHEETS.join(", ")}) and cite ONLY verified URLs discovered/read in this run.`
      : undefined,
  };
}
