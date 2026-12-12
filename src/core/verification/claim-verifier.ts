import {
  detectContradictions,
  normalizeExcerptText,
  validateEnumeratedValue,
  validateStructuredDate,
  validateStructuredNumber,
  validateStructuredUrl,
} from "@/core/verification/evidence-ledger";
import {
  type ClaimVerificationResult,
  type EvidenceLedgerEntry,
  type StructuredClaim,
  structuredClaimSchema,
  type VerificationStatus,
} from "@/core/verification/schemas";

export function verifyClaimsAgainstLedger(params: {
  claims: readonly StructuredClaim[];
  ledger: readonly EvidenceLedgerEntry[];
  authorizedRunId: string;
}): ClaimVerificationResult[] {
  const { claims, ledger, authorizedRunId } = params;
  if (claims.length === 0) {
    return [];
  }

  const parsedClaims = claims.map((c) => structuredClaimSchema.parse(c));
  const contradictions = detectContradictions(parsedClaims);
  const contradictedKeys = new Set(
    contradictions.map((c) => `${c.subject}::${c.claimType}`)
  );

  const ledgerById = new Map(ledger.map((e) => [e.evidenceId, e]));
  const results: ClaimVerificationResult[] = [];

  for (const claim of parsedClaims) {
    const reasons: string[] = [];
    const contradictionKey = `${claim.subject.trim().toLowerCase()}::${claim.claimType.trim().toLowerCase()}`;

    if (contradictedKeys.has(contradictionKey)) {
      const conflict = contradictions.find(
        (c) => `${c.subject}::${c.claimType}` === contradictionKey
      );
      results.push({
        claimId: claim.claimId,
        subject: claim.subject,
        claimType: claim.claimType,
        claimedValue: claim.claimedValue,
        status: "contradicted",
        evidenceId: claim.evidenceId ?? null,
        sourceUrl: claim.sourceUrl ?? null,
        excerptMatched: false,
        reasons: [
          `Conflicting values detected across sources: ${conflict?.distinctValues.join(" vs ") ?? "conflict"}.`,
        ],
      });
      continue;
    }

    // 1. Validate structured value type conservatively
    if (claim.valueKind === "date") {
      const v = validateStructuredDate(claim.claimedValue);
      if (v.status === "missing_unknown") {
        results.push({
          claimId: claim.claimId,
          subject: claim.subject,
          claimType: claim.claimType,
          claimedValue: null,
          status: "unknown",
          evidenceId: claim.evidenceId ?? null,
          sourceUrl: claim.sourceUrl ?? null,
          excerptMatched: false,
          reasons: [v.reason ?? "Date is unknown."],
        });
        continue;
      }
      if (v.status === "malformed") {
        results.push({
          claimId: claim.claimId,
          subject: claim.subject,
          claimType: claim.claimType,
          claimedValue: claim.claimedValue,
          status: "unverified",
          evidenceId: claim.evidenceId ?? null,
          sourceUrl: claim.sourceUrl ?? null,
          excerptMatched: false,
          reasons: [v.reason ?? "Malformed date value."],
        });
        continue;
      }
    } else if (claim.valueKind === "number") {
      const v = validateStructuredNumber(claim.claimedValue, {
        unitOrCurrency: claim.unitOrCurrency,
      });
      if (v.status === "missing_unknown") {
        results.push({
          claimId: claim.claimId,
          subject: claim.subject,
          claimType: claim.claimType,
          claimedValue: null,
          status: "unknown",
          evidenceId: claim.evidenceId ?? null,
          sourceUrl: claim.sourceUrl ?? null,
          excerptMatched: false,
          reasons: [v.reason ?? "Numeric value is unknown."],
        });
        continue;
      }
      if (v.status === "malformed") {
        results.push({
          claimId: claim.claimId,
          subject: claim.subject,
          claimType: claim.claimType,
          claimedValue: claim.claimedValue,
          status: "unverified",
          evidenceId: claim.evidenceId ?? null,
          sourceUrl: claim.sourceUrl ?? null,
          excerptMatched: false,
          reasons: [v.reason ?? "Malformed numeric value."],
        });
        continue;
      }
    } else if (claim.valueKind === "url") {
      const v = validateStructuredUrl(claim.claimedValue);
      if (v.status !== "valid") {
        results.push({
          claimId: claim.claimId,
          subject: claim.subject,
          claimType: claim.claimType,
          claimedValue: claim.claimedValue,
          status: v.status === "missing_unknown" ? "unknown" : "unverified",
          evidenceId: claim.evidenceId ?? null,
          sourceUrl: claim.sourceUrl ?? null,
          excerptMatched: false,
          reasons: [v.reason ?? "URL validation failed."],
        });
        continue;
      }
    } else if (claim.valueKind === "enum" && claim.allowedValues) {
      const v = validateEnumeratedValue(claim.claimedValue, claim.allowedValues);
      if (v.status !== "valid") {
        results.push({
          claimId: claim.claimId,
          subject: claim.subject,
          claimType: claim.claimType,
          claimedValue: claim.claimedValue,
          status: v.status === "missing_unknown" ? "unknown" : "unverified",
          evidenceId: claim.evidenceId ?? null,
          sourceUrl: claim.sourceUrl ?? null,
          excerptMatched: false,
          reasons: [v.reason ?? "Invalid enumerated value."],
        });
        continue;
      }
    } else if (
      claim.claimedValue === null ||
      claim.claimedValue === undefined ||
      (typeof claim.claimedValue === "string" &&
        (claim.claimedValue.trim().length === 0 ||
          /^(unknown|n\/a|tbd)$/i.test(claim.claimedValue.trim())))
    ) {
      results.push({
        claimId: claim.claimId,
        subject: claim.subject,
        claimType: claim.claimType,
        claimedValue: null,
        status: "unknown",
        evidenceId: claim.evidenceId ?? null,
        sourceUrl: claim.sourceUrl ?? null,
        excerptMatched: false,
        reasons: ["Claim value is absent or marked unknown."],
      });
      continue;
    }

    // 2. Check evidence record existence & run ownership
    const entry = claim.evidenceId
      ? ledgerById.get(claim.evidenceId)
      : claim.sourceUrl
        ? ledger.find(
            (e) =>
              e.runId === authorizedRunId &&
              e.category !== "discovery_snippet" &&
              e.sourceUrl === claim.sourceUrl
          )
        : undefined;

    if (!entry) {
      results.push({
        claimId: claim.claimId,
        subject: claim.subject,
        claimType: claim.claimType,
        claimedValue: claim.claimedValue,
        status: "unverified",
        evidenceId: claim.evidenceId ?? null,
        sourceUrl: claim.sourceUrl ?? null,
        excerptMatched: false,
        reasons: [
          "Referenced evidence or retrieved webpage record does not exist in this authorized run.",
        ],
      });
      continue;
    }

    if (entry.runId !== authorizedRunId) {
      results.push({
        claimId: claim.claimId,
        subject: claim.subject,
        claimType: claim.claimType,
        claimedValue: claim.claimedValue,
        status: "unverified",
        evidenceId: entry.evidenceId,
        sourceUrl: entry.sourceUrl,
        excerptMatched: false,
        reasons: ["Evidence belongs to another run or workspace."],
      });
      continue;
    }

    if (entry.category === "discovery_snippet") {
      results.push({
        claimId: claim.claimId,
        subject: claim.subject,
        claimType: claim.claimType,
        claimedValue: claim.claimedValue,
        status: "unverified",
        evidenceId: entry.evidenceId,
        sourceUrl: entry.sourceUrl,
        excerptMatched: false,
        reasons: [
          "Discovery search snippet cannot substantiate verified claims; extract full webpage content first.",
        ],
      });
      continue;
    }

    if (claim.sourceUrl && entry.sourceUrl && claim.sourceUrl !== entry.sourceUrl) {
      results.push({
        claimId: claim.claimId,
        subject: claim.subject,
        claimType: claim.claimType,
        claimedValue: claim.claimedValue,
        status: "unverified",
        evidenceId: entry.evidenceId,
        sourceUrl: claim.sourceUrl,
        excerptMatched: false,
        reasons: [
          `Claim sourceUrl (${claim.sourceUrl}) does not match stored evidence URL (${entry.sourceUrl}).`,
        ],
      });
      continue;
    }

    // 3. Literal normalized excerpt matching without mutating stored source text
    const storedTextNorm = normalizeExcerptText(entry.fullText ?? entry.excerpt).toLowerCase();
    let excerptMatched = false;

    if (claim.supportingExcerpt && claim.supportingExcerpt.trim().length > 0) {
      const needle = normalizeExcerptText(claim.supportingExcerpt).toLowerCase();
      excerptMatched = needle.length > 0 && storedTextNorm.includes(needle);
      if (!excerptMatched) {
        results.push({
          claimId: claim.claimId,
          subject: claim.subject,
          claimType: claim.claimType,
          claimedValue: claim.claimedValue,
          status: entry.truncated ? "requires_review" : "unverified",
          evidenceId: entry.evidenceId,
          sourceUrl: entry.sourceUrl,
          excerptMatched: false,
          reasons: [
            entry.truncated
              ? "Supporting excerpt was not found in retrieved portion of a truncated source."
              : "Fabricated or inaccurate excerpt: supporting quote does not appear in stored source content.",
          ],
        });
        continue;
      }
      reasons.push("Supporting excerpt verified verbatim (whitespace-normalized) in retrieved source.");
    } else {
      reasons.push("No explicit supporting excerpt supplied for semantic claim review.");
    }

    let status: VerificationStatus;
    if (!excerptMatched) {
      status = "requires_review";
    } else if (entry.truncated) {
      status = "partially_verified";
      reasons.push("Excerpt found, though source webpage extraction was truncated.");
    } else {
      status = "verified";
    }

    results.push({
      claimId: claim.claimId,
      subject: claim.subject,
      claimType: claim.claimType,
      claimedValue: claim.claimedValue,
      status,
      evidenceId: entry.evidenceId,
      sourceUrl: entry.sourceUrl,
      excerptMatched,
      reasons,
    });
  }

  return results;
}
