import type { VerifiedScholarshipFinding } from "@/core/scholarship/schemas";

export interface DeduplicationStats {
  inputCount: number;
  uniqueCount: number;
  mergedCount: number;
  mergedGroups: Array<{
    canonicalKey: string;
    keptId: string;
    mergedIds: string[];
  }>;
}

const VERIFICATION_PRIORITY: Record<string, number> = {
  verified: 5,
  partially_verified: 4,
  requires_review: 3,
  unknown: 2,
  unverified: 1,
  contradicted: 0,
};

const SOURCE_PRIORITY: Record<string, number> = {
  official_government: 5,
  official_institution: 4,
  foundation_or_provider: 3,
  unknown: 2,
  secondary_aggregator: 1,
};

export function canonicalizeScholarshipName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(20\d{2}(-\d{2,4})?)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function canonicalizeScholarshipUrl(url: string | null | undefined): string {
  if (!url) return "";
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.toLowerCase().startsWith("utm_")) {
        parsed.searchParams.delete(key);
      }
    }
    const cleanHost = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const cleanPath = parsed.pathname.replace(/\/+$/, "") || "/";
    const qs = parsed.searchParams.toString();
    return `${cleanHost}${cleanPath}${qs ? `?${qs}` : ""}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function scoreCandidateQuality(f: VerifiedScholarshipFinding): number {
  const v = VERIFICATION_PRIORITY[f.source.verificationStatus] ?? 0;
  const s = SOURCE_PRIORITY[f.source.classification] ?? 0;
  const rulesRichness =
    f.extracted.eligibilityRules.allowedEducationLevels.length +
    f.extracted.eligibilityRules.allowedCountries.length +
    f.extracted.eligibilityRules.requiredStreams.length +
    (f.extracted.eligibilityRules.minScore ? 2 : 0) +
    (f.extracted.deadlineIsoDate ? 2 : 0);

  return v * 100 + s * 20 + rulesRichness;
}

export function deduplicateScholarships(
  findings: readonly VerifiedScholarshipFinding[]
): {
  records: VerifiedScholarshipFinding[];
  stats: DeduplicationStats;
} {
  const groups = new Map<string, VerifiedScholarshipFinding[]>();
  const urlToGroupKey = new Map<string, string>();

  for (const finding of findings) {
    const nameKey = canonicalizeScholarshipName(finding.extracted.name);
    const officialUrlKey = canonicalizeScholarshipUrl(finding.extracted.officialUrl);
    const sourceUrlKey = canonicalizeScholarshipUrl(finding.extracted.sourceUrl);

    let groupKey =
      (officialUrlKey && urlToGroupKey.get(officialUrlKey)) ||
      (sourceUrlKey && urlToGroupKey.get(sourceUrlKey)) ||
      (nameKey && groups.has(`name:${nameKey}`) ? `name:${nameKey}` : null);

    if (!groupKey) {
      groupKey = nameKey ? `name:${nameKey}` : `url:${officialUrlKey || sourceUrlKey || finding.id}`;
    }

    if (officialUrlKey) urlToGroupKey.set(officialUrlKey, groupKey);
    if (sourceUrlKey) urlToGroupKey.set(sourceUrlKey, groupKey);

    const existing = groups.get(groupKey) ?? [];
    existing.push(finding);
    groups.set(groupKey, existing);
  }

  const deduped: VerifiedScholarshipFinding[] = [];
  const mergedGroups: DeduplicationStats["mergedGroups"] = [];

  for (const [key, items] of groups.entries()) {
    const sorted = [...items].sort(
      (a, b) => scoreCandidateQuality(b) - scoreCandidateQuality(a)
    );
    const primary = sorted[0];
    const allUrls = Array.from(
      new Set(
        sorted.flatMap((item) => [
          item.extracted.sourceUrl,
          ...(item.extracted.officialUrl ? [item.extracted.officialUrl] : []),
          ...item.mergedSourceUrls,
        ])
      )
    );

    deduped.push({
      ...primary,
      mergedSourceUrls: allUrls,
    });

    if (sorted.length > 1) {
      mergedGroups.push({
        canonicalKey: key,
        keptId: primary.id,
        mergedIds: sorted.slice(1).map((item) => item.id),
      });
    }
  }

  return {
    records: deduped,
    stats: {
      inputCount: findings.length,
      uniqueCount: deduped.length,
      mergedCount: findings.length - deduped.length,
      mergedGroups,
    },
  };
}
