import type {
  ExtractedScholarshipRecord,
  ScholarshipSourceVerification,
  SourceClassification,
} from "@/core/scholarship/schemas";
import {
  buildEvidenceLedger,
  normalizeExcerptText,
} from "@/core/verification/evidence-ledger";
import type { EvidenceLedgerEntry } from "@/core/verification/schemas";
import type { EvidenceRecord } from "@/types/evidence";

const AGGREGATOR_HOSTS = [
  "buddy4study.com",
  "scholarships.com",
  "fastweb.com",
  "niche.com",
  "shiksha.com",
  "collegedunia.com",
  "leverageedu.com",
  "wemakescholars.com",
  "chegg.com",
  "scholarshipportal.com",
];

function canonicalizeUrlForLookup(url: string): string {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/**
 * Classifies source authority conservatively based on domain structure.
 * Never classifies a URL as official purely from a page title or query label.
 */
export function classifyScholarshipSourceUrl(url: string): SourceClassification {
  let hostname: string;
  try {
    hostname = new URL(url.trim()).hostname.toLowerCase();
  } catch {
    return "unknown";
  }

  if (
    hostname.endsWith(".gov.in") ||
    hostname.endsWith(".nic.in") ||
    hostname.endsWith(".gov") ||
    hostname.endsWith(".gov.uk") ||
    hostname.endsWith(".gov.au") ||
    hostname.endsWith(".gc.ca") ||
    hostname === "scholarships.gov.in"
  ) {
    return "official_government";
  }

  if (
    hostname.endsWith(".edu") ||
    hostname.endsWith(".edu.in") ||
    hostname.endsWith(".ac.in") ||
    hostname.endsWith(".ac.uk") ||
    hostname.endsWith(".edu.au")
  ) {
    return "official_institution";
  }

  if (
    AGGREGATOR_HOSTS.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`)
    )
  ) {
    return "secondary_aggregator";
  }

  return "unknown";
}

export function verifyScholarshipSourceAgainstEvidence(params: {
  record: ExtractedScholarshipRecord;
  evidence: readonly EvidenceRecord[];
  runId: string;
}): ScholarshipSourceVerification {
  const { record, evidence, runId } = params;
  const ledger = buildEvidenceLedger(evidence, runId);

  const canonicalSource = canonicalizeUrlForLookup(record.sourceUrl);
  const matchingEntries = ledger.filter(
    (entry) =>
      entry.runId === runId &&
      entry.sourceUrl !== null &&
      canonicalizeUrlForLookup(entry.sourceUrl) === canonicalSource
  );

  // Prefer retrieved_source (read_webpage) over discovery_snippet (web_search)
  const retrievedEntry: EvidenceLedgerEntry | undefined =
    matchingEntries.find((e) => e.category === "retrieved_source") ??
    matchingEntries.find((e) => e.category === "discovery_snippet");

  const classification = classifyScholarshipSourceUrl(
    record.officialUrl ?? record.sourceUrl
  );

  if (!retrievedEntry) {
    return {
      sourceUrl: record.sourceUrl,
      officialUrl: record.officialUrl,
      classification,
      evidenceId: null,
      retrievedAt: null,
      verificationStatus: "unverified",
      excerptMatched: false,
      notes:
        "No matching evidence record exists in this authorized run for the claimed source URL.",
    };
  }

  if (retrievedEntry.category === "discovery_snippet") {
    return {
      sourceUrl: record.sourceUrl,
      officialUrl: record.officialUrl,
      classification,
      evidenceId: retrievedEntry.evidenceId,
      retrievedAt: retrievedEntry.retrievedAt,
      verificationStatus: "unverified",
      excerptMatched: false,
      notes:
        "Only a search discovery snippet exists; primary source text was not retrieved via read_webpage.",
    };
  }

  const sourceTextToCheck = retrievedEntry.fullText ?? retrievedEntry.excerpt;
  const normalizedSource = normalizeExcerptText(sourceTextToCheck);
  const normalizedExcerpt = normalizeExcerptText(record.supportingExcerpt);
  const excerptMatched =
    normalizedExcerpt.length >= 8 &&
    normalizedSource.includes(normalizedExcerpt);

  if (!excerptMatched) {
    return {
      sourceUrl: record.sourceUrl,
      officialUrl: record.officialUrl,
      classification,
      evidenceId: retrievedEntry.evidenceId,
      retrievedAt: retrievedEntry.retrievedAt,
      verificationStatus: "requires_review",
      excerptMatched: false,
      notes:
        "Retrieved webpage record exists, but the extracted supporting excerpt could not be matched verbatim in stored text.",
    };
  }

  if (retrievedEntry.truncated) {
    return {
      sourceUrl: record.sourceUrl,
      officialUrl: record.officialUrl,
      classification,
      evidenceId: retrievedEntry.evidenceId,
      retrievedAt: retrievedEntry.retrievedAt,
      verificationStatus: "partially_verified",
      excerptMatched: true,
      notes:
        "Supporting excerpt verified in retrieved source text; extracted webpage content was truncated.",
    };
  }

  return {
    sourceUrl: record.sourceUrl,
    officialUrl: record.officialUrl,
    classification,
    evidenceId: retrievedEntry.evidenceId,
    retrievedAt: retrievedEntry.retrievedAt,
    verificationStatus: "verified",
    excerptMatched: true,
    notes: "Primary webpage retrieved and supporting excerpt verified.",
  };
}
