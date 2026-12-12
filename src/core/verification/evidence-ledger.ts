import crypto from "node:crypto";
import { validatePublicHttpUrl } from "@/tools/schemas";
import type { EvidenceRecord } from "@/types/evidence";
import type { EvidenceCategory, EvidenceLedgerEntry, VerificationStatus } from "@/core/verification/schemas";

export function normalizeExcerptText(raw: string): string {
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function hashSourceContent(text: string): string {
  return crypto
    .createHash("sha256")
    .update(normalizeExcerptText(text))
    .digest("hex");
}

export function classifyEvidenceCategory(record: EvidenceRecord): EvidenceCategory {
  const meta = record.metadata ?? {};
  const srcRef = record.source_reference ?? {};
  if (
    Boolean(meta.isDiscoveryOnly) ||
    Boolean(srcRef.isDiscoveryOnly) ||
    srcRef.tool === "web_search"
  ) {
    return "discovery_snippet";
  }
  if (srcRef.tool === "read_webpage" || record.verification_method === "url_fetch") {
    return "retrieved_source";
  }
  if (srcRef.tool === "read_knowledge") {
    return "user_input";
  }
  if (typeof meta.category === "string") {
    const c = meta.category;
    if (
      c === "discovery_snippet" ||
      c === "retrieved_source" ||
      c === "verified_excerpt" ||
      c === "structured_value" ||
      c === "model_interpretation" ||
      c === "user_input"
    ) {
      return c;
    }
  }
  return "retrieved_source";
}

function mapRawDbStatus(raw: string): VerificationStatus {
  if (
    raw === "verified" ||
    raw === "partially_verified" ||
    raw === "unverified" ||
    raw === "contradicted" ||
    raw === "unknown" ||
    raw === "requires_review"
  ) {
    return raw;
  }
  return "unverified";
}

export function buildEvidenceLedger(
  records: readonly EvidenceRecord[],
  authorizedRunId: string
): EvidenceLedgerEntry[] {
  return records
    .filter((r) => r.run_id === authorizedRunId)
    .map((r) => {
      const category = classifyEvidenceCategory(r);
      const srcRef = r.source_reference ?? {};
      const meta = r.metadata ?? {};
      const fullText =
        typeof meta.fullContent === "string"
          ? meta.fullContent
          : typeof srcRef.fullText === "string"
            ? srcRef.fullText
            : r.excerpt.length > 0
              ? r.excerpt
              : null;

      let sourceType: EvidenceLedgerEntry["sourceType"] = "unknown";
      if (srcRef.tool === "web_search") sourceType = "search_result";
      else if (srcRef.tool === "read_webpage") sourceType = "webpage_extract";
      else if (srcRef.tool === "read_knowledge") sourceType = "knowledge_context";
      else if (
        srcRef.tool === "generate_spreadsheet" ||
        srcRef.tool === "generate_report"
      ) {
        sourceType = "artifact";
      }

      return {
        evidenceId: r.id,
        runId: r.run_id,
        stepId: r.step_id,
        category,
        sourceUrl: r.source_url,
        sourceType,
        retrievedAt: r.retrieved_at,
        excerpt: r.excerpt,
        fullText,
        contentHash: hashSourceContent(fullText ?? r.excerpt),
        truncated: Boolean(meta.truncated),
        verificationMethod: r.verification_method,
        verificationStatus: mapRawDbStatus(r.verification_status),
        claims: Array.isArray(meta.claims)
          ? (meta.claims as string[]).map(String)
          : [],
      };
    });
}

// =========================================================================
// Generic Structured Value Verification Helpers (Reusable across pillars)
// =========================================================================

export interface ValueValidationOutcome {
  status: "valid" | "missing_unknown" | "malformed" | "contradicted";
  normalizedValue: unknown;
  unitOrCurrency?: string;
  reason?: string;
}

export function validateStructuredDate(raw: unknown): ValueValidationOutcome {
  if (raw === null || raw === undefined) {
    return { status: "missing_unknown", normalizedValue: null, reason: "Date is absent/unknown." };
  }
  if (typeof raw !== "string") {
    return { status: "malformed", normalizedValue: null, reason: "Date value must be a string." };
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    /^(unknown|tbd|n\/a|varies|not specified|rolling)$/i.test(trimmed)
  ) {
    return { status: "missing_unknown", normalizedValue: null, reason: `Date is explicitly unknown (${trimmed || "empty"}).` };
  }

  // Strict ISO-8601 calendar date YYYY-MM-DD check (rejects impossible dates like 2026-02-31)
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return {
        status: "malformed",
        normalizedValue: null,
        reason: `Calendar date "${trimmed}" does not exist.`,
      };
    }
    return { status: "valid", normalizedValue: trimmed };
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) {
    return {
      status: "malformed",
      normalizedValue: null,
      reason: `Unparseable date string "${trimmed}".`,
    };
  }
  return {
    status: "valid",
    normalizedValue: new Date(parsedMs).toISOString().slice(0, 10),
  };
}

export function validateStructuredNumber(
  raw: unknown,
  options?: { unitOrCurrency?: string; min?: number; max?: number }
): ValueValidationOutcome {
  if (raw === null || raw === undefined) {
    return { status: "missing_unknown", normalizedValue: null, reason: "Numeric value is absent." };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || /^(unknown|n\/a|tbd)$/i.test(trimmed)) {
      return { status: "missing_unknown", normalizedValue: null, reason: "Numeric value is unknown." };
    }
    const cleaned = trimmed.replace(/,/g, "");
    const num = Number(cleaned);
    if (!Number.isFinite(num)) {
      return { status: "malformed", normalizedValue: null, reason: `Invalid numeric string "${trimmed}".` };
    }
    if (options?.min !== undefined && num < options.min) {
      return { status: "malformed", normalizedValue: num, reason: `Value ${num} below minimum ${options.min}.` };
    }
    if (options?.max !== undefined && num > options.max) {
      return { status: "malformed", normalizedValue: num, reason: `Value ${num} exceeds maximum ${options.max}.` };
    }
    return {
      status: "valid",
      normalizedValue: num,
      unitOrCurrency: options?.unitOrCurrency,
    };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { status: "malformed", normalizedValue: null, reason: "Number is not finite." };
    }
    if (options?.min !== undefined && raw < options.min) {
      return { status: "malformed", normalizedValue: raw, reason: `Value ${raw} below minimum ${options.min}.` };
    }
    if (options?.max !== undefined && raw > options.max) {
      return { status: "malformed", normalizedValue: raw, reason: `Value ${raw} exceeds maximum ${options.max}.` };
    }
    return {
      status: "valid",
      normalizedValue: raw,
      unitOrCurrency: options?.unitOrCurrency,
    };
  }
  return { status: "malformed", normalizedValue: null, reason: "Expected a numeric value." };
}

export function validateStructuredUrl(raw: unknown): ValueValidationOutcome {
  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim().length === 0)) {
    return { status: "missing_unknown", normalizedValue: null, reason: "URL is absent." };
  }
  if (typeof raw !== "string") {
    return { status: "malformed", normalizedValue: null, reason: "URL must be a string." };
  }
  const check = validatePublicHttpUrl(raw);
  if (!check.ok) {
    return { status: "malformed", normalizedValue: null, reason: check.reason };
  }
  return { status: "valid", normalizedValue: check.normalizedUrl };
}

export function validateRequiredFields(
  record: Record<string, unknown>,
  requiredKeys: readonly string[]
): { valid: boolean; missingKeys: string[] } {
  const missingKeys: string[] = [];
  for (const key of requiredKeys) {
    const val = record[key];
    // Preserve explicit 0 or false as present; only null, undefined, and empty string are missing.
    if (
      val === null ||
      val === undefined ||
      (typeof val === "string" && val.trim().length === 0)
    ) {
      missingKeys.push(key);
    }
  }
  return { valid: missingKeys.length === 0, missingKeys };
}

export function validateEnumeratedValue(
  raw: unknown,
  allowedValues: readonly string[]
): ValueValidationOutcome {
  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim().length === 0)) {
    return { status: "missing_unknown", normalizedValue: null, reason: "Enumerated value is absent." };
  }
  const str = String(raw).trim();
  const match = allowedValues.find((v) => v.toLowerCase() === str.toLowerCase());
  if (!match) {
    return {
      status: "malformed",
      normalizedValue: null,
      reason: `Value "${str}" is not in allowed set [${allowedValues.join(", ")}].`,
    };
  }
  return { status: "valid", normalizedValue: match };
}

export function detectDuplicateRecords<T>(
  records: readonly T[],
  keyFn: (record: T) => string
): Array<{ key: string; indices: number[] }> {
  const map = new Map<string, number[]>();
  records.forEach((rec, idx) => {
    const key = keyFn(rec).trim().toLowerCase();
    const list = map.get(key) ?? [];
    list.push(idx);
    map.set(key, list);
  });
  return Array.from(map.entries())
    .filter(([, indices]) => indices.length > 1)
    .map(([key, indices]) => ({ key, indices }));
}

export function detectContradictions<
  T extends { subject: string; claimType: string; claimedValue: unknown; unitOrCurrency?: string }
>(claims: readonly T[]): Array<{ subject: string; claimType: string; distinctValues: string[] }> {
  const grouped = new Map<string, Set<string>>();
  for (const claim of claims) {
    if (claim.claimedValue === null || claim.claimedValue === undefined) {
      continue;
    }
    const key = `${claim.subject.trim().toLowerCase()}::${claim.claimType.trim().toLowerCase()}`;
    const serialized = `${JSON.stringify(claim.claimedValue)}${claim.unitOrCurrency ? ` ${claim.unitOrCurrency}` : ""}`;
    const set = grouped.get(key) ?? new Set<string>();
    set.add(serialized);
    grouped.set(key, set);
  }
  const conflicts: Array<{ subject: string; claimType: string; distinctValues: string[] }> = [];
  for (const [key, values] of grouped.entries()) {
    if (values.size > 1) {
      const [subject, claimType] = key.split("::");
      conflicts.push({
        subject,
        claimType,
        distinctValues: Array.from(values),
      });
    }
  }
  return conflicts;
}
