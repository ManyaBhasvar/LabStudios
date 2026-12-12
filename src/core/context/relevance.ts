import type { AgentPlan, BoundedObservation } from "@/core/harness/types";
import type { EvidenceRecord } from "@/types/evidence";

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "using",
  "about",
  "your",
  "have",
  "what",
  "when",
  "where",
  "which",
  "will",
  "must",
  "only",
  "at",
  "in",
  "on",
  "to",
  "of",
  "a",
  "an",
  "is",
  "are",
  "or",
  "be",
  "by",
]);

export function extractKeywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  return Array.from(new Set(words));
}

export function buildTaskKeywords(params: {
  userRequest: string;
  plan: AgentPlan | null;
  knowledgeContext: Record<string, unknown>;
  activeTools: readonly string[];
}): string[] {
  const combined = [
    params.userRequest,
    params.plan?.objective ?? "",
    ...(params.plan?.steps.map((s) => s.title) ?? []),
    Object.values(params.knowledgeContext)
      .filter((v) => typeof v === "string" || typeof v === "number")
      .join(" "),
    ...params.activeTools,
  ].join(" ");

  return extractKeywords(combined);
}

export function scoreTextRelevance(
  text: string,
  keywords: readonly string[]
): number {
  if (!text || keywords.length === 0) {
    return 0;
  }
  const lower = text.toLowerCase();
  let hits = 0;
  for (const kw of keywords) {
    if (lower.includes(kw)) {
      hits += 1;
    }
  }
  return hits;
}

export function selectRelevantExcerpt(params: {
  text: string;
  keywords: readonly string[];
  maxChars: number;
}): { excerpt: string; compacted: boolean } {
  const { text, keywords, maxChars } = params;
  if (text.length <= maxChars) {
    return { excerpt: text, compacted: false };
  }

  const paragraphs = text
    .split(/\n{1,2}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (paragraphs.length <= 1) {
    return {
      excerpt: `${text.slice(0, Math.max(80, maxChars - 58))} [excerpt compacted; original evidence preserved]`,
      compacted: true,
    };
  }

  const scored = paragraphs.map((paragraph, idx) => ({
    paragraph,
    idx,
    score:
      scoreTextRelevance(paragraph, keywords) + (idx === 0 ? 0.5 : 0),
  }));

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const chosenIndices = new Set<number>();
  let totalChars = 0;
  const budget = Math.max(120, maxChars - 50);

  for (const item of scored) {
    if (totalChars + item.paragraph.length + 2 <= budget) {
      chosenIndices.add(item.idx);
      totalChars += item.paragraph.length + 2;
    } else if (chosenIndices.size === 0) {
      chosenIndices.add(item.idx);
      break;
    }
  }

  const ordered = paragraphs
    .filter((_p, idx) => chosenIndices.has(idx))
    .join("\n")
    .slice(0, budget);

  return {
    excerpt: `${ordered} [excerpt compacted; original evidence preserved]`,
    compacted: true,
  };
}

export function selectRelevantEvidence(params: {
  evidence: readonly EvidenceRecord[];
  keywords: readonly string[];
  maxItems?: number;
  maxExcerptChars?: number;
}): Array<{
  id: string;
  sourceUrl: string | null;
  verificationMethod: string;
  verificationStatus: string;
  retrievedAt: string;
  truncatedOriginal: boolean;
  excerpt: string;
  untrustedExternalData: true;
}> {
  const {
    evidence,
    keywords,
    maxItems = 5,
    maxExcerptChars = 700,
  } = params;

  const ranked = evidence
    .map((ev, index) => {
      const isDiscovery = Boolean(
        (ev.metadata as Record<string, unknown> | undefined)?.isDiscoveryOnly
      );
      const baseScore = scoreTextRelevance(
        `${ev.source_url ?? ""} ${ev.excerpt}`,
        keywords
      );
      return {
        ev,
        index,
        score: baseScore + (isDiscovery ? 0 : 2),
      };
    })
    .sort((a, b) => b.score - a.score || b.index - a.index)
    .slice(0, maxItems);

  return ranked.map(({ ev }) => {
    const truncatedOriginal = Boolean(
      (ev.metadata as Record<string, unknown> | undefined)?.truncated
    );
    const compacted = selectRelevantExcerpt({
      text: ev.excerpt,
      keywords,
      maxChars: maxExcerptChars,
    });
    return {
      id: ev.id,
      sourceUrl: ev.source_url,
      verificationMethod: ev.verification_method,
      verificationStatus: ev.verification_status,
      retrievedAt: ev.retrieved_at,
      truncatedOriginal,
      excerpt: compacted.excerpt,
      untrustedExternalData: true as const,
    };
  });
}

export function scoreObservationRelevance(
  observation: BoundedObservation,
  keywords: readonly string[]
): number {
  const text = `${observation.actionName} ${observation.summary} ${observation.untrustedDataExcerpt ?? ""}`;
  return (
    scoreTextRelevance(text, keywords) +
    (observation.artifactId ? 3 : 0) +
    (observation.status === "failed" ? 1 : 0)
  );
}
