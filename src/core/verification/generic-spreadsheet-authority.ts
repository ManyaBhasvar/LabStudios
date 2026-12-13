import { buildEvidenceLedger } from "@/core/verification/evidence-ledger";
import type { EvidenceLedgerEntry } from "@/core/verification/schemas";
import type { GenerateSpreadsheetInput } from "@/tools/schemas";
import type { EvidenceRecord } from "@/types/evidence";

export type TrustedVerificationLabel =
  | "Verified"
  | "Partially Verified"
  | "Unverified"
  | "Contradicted"
  | "Requires Review";

export interface TrustedVerificationAssessment {
  label: TrustedVerificationLabel;
  reason: string;
}

const VERIFICATION_COLUMN_RE = /\b(?:verif\w*|evidence|validat\w*|support\w*|claim\w*|proof|status)\b/i;
const ENTITY_COLUMN_RE = /\b(?:course|name|title|tool|framework|library|database|platform|product|service|provider|item|resource|model|vendor|solution)\b/i;
const URL_COLUMN_RE = /\b(?:url|link|source|website|homepage)\b/i;

function canonicalizeUrl(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Derives the authoritative verification label for one research row from the
 * evidence ledger only. Model-authored verification wording is never trusted.
 */
export function assessRowVerification(params: {
  entityName: string;
  citedUrls: readonly string[];
  ledgerByUrl: Map<string, EvidenceLedgerEntry[]>;
}): TrustedVerificationAssessment {
  const urls = params.citedUrls
    .map((url) => canonicalizeUrl(url))
    .filter((url): url is string => Boolean(url));

  if (urls.length === 0) {
    return {
      label: "Unverified",
      reason: "no source reference exists for this row",
    };
  }

  const entries = urls.flatMap((url) => params.ledgerByUrl.get(url) ?? []);
  const retrieved = entries.filter(
    (entry) =>
      entry.category === "retrieved_source" || entry.category === "verified_excerpt"
  );

  if (retrieved.length === 0) {
    return {
      label: "Unverified",
      reason: "the cited source was not retrieved in this run",
    };
  }

  const name = normalizeName(params.entityName);
  const mentionsEntity =
    name.length > 0 &&
    retrieved.some((entry) =>
      normalizeName(`${entry.excerpt ?? ""} ${entry.fullText ?? ""}`).includes(name)
    );

  if (!mentionsEntity) {
    return {
      label: "Requires Review",
      reason: "the retrieved source does not establish this row's identity",
    };
  }

  return {
    label: "Partially Verified",
    reason: "the retrieved source mentions this result, but attribute-level support is not established",
  };
}

/**
 * Replaces model-authored verification cells on generic research workbooks with
 * labels derived from the evidence ledger, before the artifact reaches private
 * storage. Non-research spreadsheet layouts are left unchanged.
 */
export function enforceAuthoritativeGenericSpreadsheet(params: {
  input: GenerateSpreadsheetInput;
  evidence: readonly EvidenceRecord[];
  runId: string;
}): GenerateSpreadsheetInput {
  const ledger = buildEvidenceLedger(params.evidence, params.runId);
  const ledgerByUrl = new Map<string, EvidenceLedgerEntry[]>();
  for (const entry of ledger) {
    if (!entry.sourceUrl) continue;
    const canonical = canonicalizeUrl(entry.sourceUrl);
    if (!canonical) continue;
    const existing = ledgerByUrl.get(canonical) ?? [];
    existing.push(entry);
    ledgerByUrl.set(canonical, existing);
  }

  if (ledgerByUrl.size === 0) {
    return params.input;
  }

  const sheets = params.input.sheets.map((sheet) => {
    const headers = sheet.columns.map((column) => cellText(column));
    const verificationColumns = headers
      .map((header, index) => ({ header, index }))
      .filter(({ header }) => VERIFICATION_COLUMN_RE.test(header));
    if (verificationColumns.length === 0) {
      return sheet;
    }

    const entityIndex = Math.max(
      0,
      headers.findIndex((header) => ENTITY_COLUMN_RE.test(header))
    );
    const urlIndexes = headers
      .map((header, index) => ({ header, index }))
      .filter(({ header }) => URL_COLUMN_RE.test(header))
      .map(({ index }) => index);

    if (urlIndexes.length === 0) {
      return {
        ...sheet,
        rows: sheet.rows.map((row) =>
          row.map((cell, index) =>
            verificationColumns.some((column) => column.index === index)
              ? "Unverified: no source reference exists for this row"
              : cell
          )
        ),
      };
    }

    return {
      ...sheet,
      rows: sheet.rows.map((row) => {
        const entityName = cellText(row[entityIndex]);
        const citedUrls = urlIndexes.map((index) => cellText(row[index])).filter(Boolean);
        const assessment = assessRowVerification({
          entityName,
          citedUrls,
          ledgerByUrl,
        });
        return row.map((cell, index) =>
          verificationColumns.some((column) => column.index === index)
            ? `${assessment.label}: ${assessment.reason}`
            : cell
        );
      }),
    };
  });

  return { ...params.input, sheets };
}
