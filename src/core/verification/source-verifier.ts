import {
  normalizeExcerptText,
  classifyEvidenceCategory,
} from "@/core/verification/evidence-ledger";
import type {
  EvidenceLedgerEntry,
  OfficialSourceClassification,
  SourceVerificationResult,
  VerificationStatus,
} from "@/core/verification/schemas";
import { validatePublicHttpUrl } from "@/tools/schemas";

function classifyOfficialStatus(sourceUrl: string | null): OfficialSourceClassification {
  if (!sourceUrl) {
    return "unknown";
  }
  // Never assume authority solely from URL strings or page titles.
  // Authoritative domain verification requires trusted registry rules in future pillar checkpoints.
  return "unknown";
}

export function verifySourcesFromLedger(
  entries: readonly EvidenceLedgerEntry[],
  authorizedRunId: string
): SourceVerificationResult[] {
  const seenUrls = new Map<string, string>();
  const results: SourceVerificationResult[] = [];

  for (const entry of entries) {
    const reasons: string[] = [];
    let status: VerificationStatus = "unverified";

    if (entry.runId !== authorizedRunId) {
      results.push({
        evidenceId: entry.evidenceId,
        sourceUrl: entry.sourceUrl,
        category: entry.category,
        officialStatus: "unknown",
        status: "unverified",
        retrievedAt: entry.retrievedAt,
        truncated: entry.truncated,
        reasons: ["Evidence record does not belong to the authorized run."],
      });
      continue;
    }

    if (entry.sourceType === "artifact" || entry.sourceType === "knowledge_context") {
      results.push({
        evidenceId: entry.evidenceId,
        sourceUrl: entry.sourceUrl,
        category: entry.category,
        officialStatus: "unknown",
        status: entry.excerpt.trim().length > 0 ? "verified" : "unverified",
        retrievedAt: entry.retrievedAt,
        truncated: entry.truncated,
        reasons: [
          entry.sourceType === "knowledge_context"
            ? "Authorized workspace knowledge snapshot record."
            : "Tool-recorded artifact output reference.",
        ],
      });
      continue;
    }

    if (!entry.sourceUrl) {
      results.push({
        evidenceId: entry.evidenceId,
        sourceUrl: null,
        category: entry.category,
        officialStatus: "unknown",
        status: "unverified",
        retrievedAt: entry.retrievedAt,
        truncated: entry.truncated,
        reasons: ["External source URL is missing."],
      });
      continue;
    }

    const urlCheck = validatePublicHttpUrl(entry.sourceUrl);
    if (!urlCheck.ok) {
      results.push({
        evidenceId: entry.evidenceId,
        sourceUrl: entry.sourceUrl,
        category: entry.category,
        officialStatus: "unknown",
        status: "unverified",
        retrievedAt: entry.retrievedAt,
        truncated: entry.truncated,
        reasons: [`Invalid source URL: ${urlCheck.reason}`],
      });
      continue;
    }

    const normalizedUrl = urlCheck.normalizedUrl;
    const duplicateKey = `${entry.category}:${normalizedUrl}`;
    const priorId = seenUrls.get(duplicateKey);
    if (!priorId) {
      seenUrls.set(duplicateKey, entry.evidenceId);
    } else {
      reasons.push(`Duplicate source record of earlier evidence ${priorId}.`);
    }

    const textLen = normalizeExcerptText(entry.fullText ?? entry.excerpt).length;

    if (entry.category === "discovery_snippet") {
      status = "unverified";
      reasons.push(
        "Discovery snippet from web search only; retrieved full page content is required before treating claims as source-verified."
      );
    } else if (textLen === 0) {
      status = "unverified";
      reasons.push("Retrieved source text is empty.");
    } else if (entry.truncated) {
      status = "partially_verified";
      reasons.push(
        "Retrieved webpage text was truncated at extraction limit; unextracted sections remain unknown."
      );
    } else {
      status = "verified";
      reasons.push("Source URL retrieved cleanly during this authorized run.");
    }

    results.push({
      evidenceId: entry.evidenceId,
      sourceUrl: normalizedUrl,
      category: entry.category ?? classifyEvidenceCategory,
      officialStatus: classifyOfficialStatus(normalizedUrl),
      status,
      retrievedAt: entry.retrievedAt,
      truncated: entry.truncated,
      duplicateOfEvidenceId: priorId,
      reasons,
    });
  }

  return results;
}
