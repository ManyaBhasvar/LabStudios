import type { AgentDefinition } from "@/core/harness/types";
import type {
  ArtifactVerificationResult,
  ClaimVerificationResult,
  CriterionEvaluationResult,
  EvidenceLedgerEntry,
  StructuredClaim,
  VerificationIssue,
} from "@/core/verification/schemas";

export interface ExtractedArtifactTable {
  sheetName: string;
  headers: string[];
  rows: string[][];
}

export interface ExtractedArtifactContent {
  artifactId: string;
  filename: string;
  fileFormat: string;
  tables: ExtractedArtifactTable[];
  markdownText: string | null;
}

export interface GenericMandatoryConstraint {
  kind: "cost_free" | "level_beginner" | "pacing_self_paced";
  label: string;
}

export interface GenericObjectiveRequirements {
  minRequiredResults: number | null;
  maxRequestedResults: number | null;
  requireDistinctEntities: boolean;
  requireRetrievedSources: boolean;
  requireOfficialSources: boolean;
  mandatoryConstraints: GenericMandatoryConstraint[];
  preferredAttributes: string[];
  requiredColumnsHints: string[];
  unsupportedRequirements: string[];
  requestedFormat: "xlsx" | "md" | null;
  topicKeywords: string[];
}

export interface GenericDeliverableEntity {
  rawName: string;
  normalizedKey: string;
  provider?: string;
  citedUrls: string[];
  rowValuesByHeader: Record<string, string>;
  hasRetrievedSourceEvidence: boolean;
  isSnippetOnly: boolean;
  violatedConstraints: string[];
  missingAttributes: string[];
}

export interface GenericObjectiveEvaluationResult {
  requirements: GenericObjectiveRequirements;
  verifiedEntityCount: number;
  distinctRawEntityCount: number;
  entities: GenericDeliverableEntity[];
  derivedClaims: StructuredClaim[];
  criteria: CriterionEvaluationResult[];
  issues: VerificationIssue[];
  summaryConsistent: boolean;
  authoritativeSummaryNote: string;
}

const WORD_TO_NUM: Record<string, number> = {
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

const COMPARABLE_ENTITY_NOUNS = [
  "courses?",
  "tutorials?",
  "classes",
  "programs?",
  "tools?",
  "frameworks?",
  "librar(?:y|ies)",
  "platforms?",
  "databases?",
  "options?",
  "providers?",
  "resources?",
  "services?",
  "products?",
  "vendors?",
  "models?",
  "alternatives?",
  "examples?",
  "entries",
  "rows",
  "items",
  "records",
  "results",
  "recommendations?",
  "candidates?",
  "guides?",
  "articles?",
  "benchmarks?",
  "sources?",
  "solutions?",
  "plans?",
  "packages?",
  "ecosystems?",
].join("|");

const QUANTITY_ADJECTIVE_GAP = "(?:[a-z0-9-]+[,\\s]+){0,6}?";
const DISQUALIFYING_PRECEDING_RE =
  /\b(?:class|grade|std|standard|es|version|ver|v|level|step|stage|part|section|chapter|module|top|phase)\s*$/i;
const DISQUALIFYING_FOLLOWING_RE =
  /^\s*(?:[-–]|%|percent|percentile|hours?|hrs?|minutes?|mins?|seconds?|secs?|days?|weeks?|months?|years?|yrs?|usd|inr|rs\.?|dollars?|rupees?|lakhs?|cr\b)/i;

const NON_ENTITY_ROW_PREFIX_RE =
  /^(?:legend\b|note\b|notes\b|summary\b|total\b|disclaimer\b|methodology\b|source\s+notes?\b|important\s+note|none\b|unknown$|tbd$|placeholder\b|no\s+qualifying|n\/a$|-+$)/i;

function parseCountToken(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (lower in WORD_TO_NUM) return WORD_TO_NUM[lower];
  const n = Number.parseInt(lower, 10);
  return Number.isFinite(n) && n >= 1 && n <= 50 ? n : null;
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeEntityKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/['"`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extractUrlsFromStrings(values: readonly string[]): string[] {
  const urls: string[] = [];
  const re = /https?:\/\/[^\s<>"')\]]+/gi;
  for (const val of values) {
    for (const m of val.matchAll(re)) {
      const cleaned = m[0].replace(/[.,;:]+$/, "");
      if (cleaned && !urls.includes(cleaned)) {
        urls.push(cleaned);
      }
    }
  }
  return urls;
}

function canonicalizeUrl(url: string): string {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function extractSignificantTokens(text: string): string[] {
  const stop = new Set([
    "the",
    "and",
    "for",
    "with",
    "from",
    "into",
    "your",
    "learn",
    "course",
    "courses",
    "official",
    "free",
    "guide",
    "docs",
    "www",
    "http",
    "https",
    "com",
    "org",
    "edu",
  ]);
  return normalizeEntityKey(text)
    .split(" ")
    .filter((t) => t.length >= 3 && !stop.has(t));
}

// Entity identity must occur in the retrieved body. A provider host, a shared
// keyword, or a model-authored excerpt alone cannot substantiate another entity.
function entityEvidence(name: string, entries: readonly EvidenceLedgerEntry[]): EvidenceLedgerEntry[] {
  const key = normalizeEntityKey(name);
  return entries.filter((entry) =>
    key.length > 2 && entry.sourceType === "webpage_extract" &&
    !entry.truncated && entry.verificationStatus !== "contradicted" &&
    ` ${normalizeEntityKey(entry.fullText ?? entry.excerpt)} `.includes(` ${key} `)
  );
}

function supportsAttribute(entry: EvidenceLedgerEntry, name: string, positive: RegExp): boolean {
  const text = entry.fullText ?? entry.excerpt;
  // Match a paragraph explicitly associated with this entity, rather than any
  // positive word anywhere on a multi-entity comparison page.
  return text.split(/\n\s*\n|(?<=[.!?;])\s+/).some((paragraph) =>
    normalizeEntityKey(paragraph).includes(normalizeEntityKey(name)) &&
    positive.test(paragraph) &&
    !/\b(?:not free|not beginner|not self[- ]paced|paid only|subscription required)\b/i.test(paragraph)
  );
}

function hasPrimaryProviderSource(provider: string, entries: readonly EvidenceLedgerEntry[]): boolean {
  const tokens = extractSignificantTokens(provider);
  return entries.some((entry) => {
    try {
      const host = new URL(entry.sourceUrl ?? "").hostname.toLowerCase();
      return tokens.some((token) => token.length >= 4 && host.split(".").some((part) => part === token));
    } catch { return false; }
  });
}

function hasPreferenceClause(text: string, term: RegExp): boolean {
  const sentences = text.split(/[.;\n,]/);
  let foundPreferredOnly = false;
  for (const s of sentences) {
    if (!term.test(s)) continue;
    const isPref = /\b(?:prefer|preferably|ideally|optional(?:ly)?|bonus|if\s+possible)\b/i.test(
      s
    );
    const isStrict = /\b(?:only\s+include|must\s+be|strictly|require[sd]?|mandatory|compare\s+\w+\s+free|at\s+least)\b/i.test(
      s
    );
    if (isPref && !isStrict) {
      foundPreferredOnly = true;
    } else {
      return false;
    }
  }
  return foundPreferredOnly;
}

export function extractGenericObjectiveRequirements(params: {
  userRequest?: string;
  successCriteria?: readonly string[];
  enabledTools?: readonly string[];
}): GenericObjectiveRequirements {
  const objective = (params.userRequest ?? "").trim();
  const criteriaList = (params.successCriteria ?? [])
    .map((c) => c.trim())
    .filter(Boolean);
  const combined = [objective, ...criteriaList].filter(Boolean).join(". ");

  let minRequiredResults: number | null = null;
  let maxRequestedResults: number | null = null;
  const unsupportedQuantityModifiers: string[] = [];

  // Scan user objective and configured criteria in priority order (never reducing strictness)
  const sourcesToParse = [objective, ...criteriaList].filter(Boolean);

  for (const text of sourcesToParse) {
    // 1. Range: "two to three courses", "2-3 tools"
    const coveredIndices: Array<[number, number]> = [];
    const rangeRe = new RegExp(
      `\\b(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s*(?:to|-)\\s*(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+${QUANTITY_ADJECTIVE_GAP}(?:${COMPARABLE_ENTITY_NOUNS})\\b`,
      "gi"
    );
    for (const m of text.matchAll(rangeRe)) {
      const idx = m.index ?? 0;
      if (DISQUALIFYING_PRECEDING_RE.test(text.slice(Math.max(0, idx - 24), idx))) {
        continue;
      }
      const lo = parseCountToken(m[1]);
      const hi = parseCountToken(m[2]);
      if (lo !== null && hi !== null && lo <= hi) {
        coveredIndices.push([idx, idx + m[0].length]);
        minRequiredResults =
          minRequiredResults === null ? lo : Math.max(minRequiredResults, lo);
        maxRequestedResults =
          maxRequestedResults === null ? hi : Math.min(maxRequestedResults, hi);
      }
    }

    // 2. Explicit upper bound only ("up to 3 libraries", "at most three courses") -> cap without imposing floor
    const upToRe = new RegExp(
      `\\b(?:up\\s+to|at\\s+most|maximum\\s+of)\\s+(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+${QUANTITY_ADJECTIVE_GAP}(?:${COMPARABLE_ENTITY_NOUNS})\\b`,
      "gi"
    );
    for (const m of text.matchAll(upToRe)) {
      const idx = m.index ?? 0;
      const hi = parseCountToken(m[1]);
      if (hi !== null) {
        maxRequestedResults =
          maxRequestedResults === null ? hi : Math.min(maxRequestedResults, hi);
        coveredIndices.push([idx, idx + m[0].length]);
      }
    }

    // 3. Minimum / exact quantity ("at least two courses", "find two distinct ... courses", "compare 2 databases", "exactly 3 tools")
    const countRe = new RegExp(
      `\\b(?:at\\s+least\\s+|exactly\\s+|compare\\s+|find\\s+|research\\s+|identify\\s+|list\\s+|evaluate\\s+|select\\s+)?(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+${QUANTITY_ADJECTIVE_GAP}(?:${COMPARABLE_ENTITY_NOUNS})\\b`,
      "gi"
    );
    for (const m of text.matchAll(countRe)) {
      const idx = m.index ?? 0;
      const numOffset = m[0].toLowerCase().indexOf(m[1].toLowerCase());
      const numEndIdx = idx + Math.max(0, numOffset) + m[1].length;
      if (
        coveredIndices.some(([s, e]) => idx >= s && idx < e) ||
        DISQUALIFYING_PRECEDING_RE.test(text.slice(Math.max(0, idx - 24), idx)) ||
        DISQUALIFYING_FOLLOWING_RE.test(text.slice(numEndIdx, numEndIdx + 24))
      ) {
        continue;
      }
      // Avoid interpreting singular article "one short summary" as quantitative >=1 requirement unless noun is distinct/compared/requested count >= 2
      const val = parseCountToken(m[1]);
      if (val === null) continue;
      const modifiers = m[0].slice(m[0].indexOf(m[1]) + m[1].length).trim().split(/\s+/).slice(0, -1);
      const unknownModifiers = modifiers.filter((word) => !/^(?:distinct|different|unique|free|beginner(?:-friendly)?|friendly|self-paced|online|evidence-backed|supported|verified|relevant|official|primary|open|source|and)$/i.test(word) && !/[A-Z]/.test(word));
      if (unknownModifiers.length) unsupportedQuantityModifiers.push(`Unverified requested result characteristic(s): ${unknownModifiers.join(", ")}`);
      minRequiredResults =
        minRequiredResults === null ? val : Math.max(minRequiredResults, val);
      if (/\bexactly\b/i.test(m[0])) {
        maxRequestedResults = maxRequestedResults === null ? val : Math.min(maxRequestedResults, val);
      }
    }
  }

  const requireDistinctEntities =
    (minRequiredResults !== null && minRequiredResults >= 2) ||
    /\b(?:distinct|different|unique)\b/i.test(combined);

  const asksForSourcesOrPages =
    /\b(?:official\s+(?:course\s+|provider\s+|product\s+|documentation\s+|source\s+)?(?:pages?|links?|urls?|sites?|portals?|websites?|sources?)|retrieve\s+(?:official|supporting|primary|source)|supporting\s+(?:evidence|sources?|links?|urls?)|verified\s+(?:facts?|details|sources?|links?)|include\s+(?:their\s+)?(?:links?|urls?|sources?)|primary\s+sources?)\b/i.test(
      combined
    );

  // Disabled capabilities cannot silently waive an objective requirement.
  const requireRetrievedSources = asksForSourcesOrPages;
  const requireOfficialSources = /\b(?:official|primary)\b/i.test(combined);

  const mandatoryConstraints: GenericMandatoryConstraint[] = [];
  const preferredAttributes: string[] = [];

  if (/\bfree\b/i.test(combined)) {
    if (hasPreferenceClause(combined, /\bfree\b/i)) {
      preferredAttributes.push("free");
    } else {
      mandatoryConstraints.push({
        kind: "cost_free",
        label: "Free access required (no paid-only core requirement)",
      });
    }
  }

  if (/\bbeginner(?:[- ]friendly)?\b/i.test(combined)) {
    if (hasPreferenceClause(combined, /\bbeginner/i)) {
      preferredAttributes.push("beginner");
    } else if (
      /\b(?:only\s+(?:include\s+)?beginner|must\s+be\s+beginner|beginner[- ]friendly\b|for\s+beginners?\b)\b/i.test(
        combined
      ) || new RegExp(`\\bbeginner\\b[^.\\n]{0,80}\\b(?:${COMPARABLE_ENTITY_NOUNS})\\b`, "i").test(combined)
    ) {
      mandatoryConstraints.push({
        kind: "level_beginner",
        label: "Beginner suitability required",
      });
    }
  }

  if (/\bself[- ]paced\b/i.test(combined)) {
    if (hasPreferenceClause(combined, /\bself[- ]paced\b/i)) {
      preferredAttributes.push("self-paced");
    } else {
      mandatoryConstraints.push({
        kind: "pacing_self_paced",
        label: "Self-paced delivery expected",
      });
    }
  }

  const requiredColumnsHints: string[] = [];
  if (/\bofficial\s+(?:course\s+|provider\s+)?(?:links?|urls?)\b/i.test(combined)) {
    requiredColumnsHints.push("Official URL / Link");
  }
  if (/\b(?:include|required?|must)\b[^.\n]*\b(?:cost|pricing)\b/i.test(combined)) {
    requiredColumnsHints.push("Cost / Pricing");
  }
  for (const field of ["duration", "provider", "prerequisites", "license"]) {
    if (new RegExp(`\\b(?:include|required?|must)\\b[^.\\n]*\\b${field}\\b`, "i").test(combined)) requiredColumnsHints.push(field);
  }
  const unsupportedRequirements = [...unsupportedQuantityModifiers, ...sourcesToParse.flatMap((text) => text.split(/[.;\n]/)).filter((clause) =>
    /\b(?:must|mandatory|require[sd]?|only include|exclude|without)\b/i.test(clause) &&
    (/\b(?:accredit|certificate|no ads|privacy|accessible|accessibility|exclude|without|not include|age|language|region|country)\b/i.test(clause) ||
      !/\b(?:free|beginner|self[- ]paced|source|sources|evidence|xlsx|excel|markdown|workbook|report|courses?|tools?|databases?|results?|duration|provider|cost|pricing|prerequisites|license)\b/i.test(clause))
  ).map((text) => text.trim())];
  const requestedFormat = /\b(?:excel|xlsx)\b/i.test(objective) ? "xlsx"
    : /\bmarkdown\b/i.test(objective) ? "md" : null;
  const topicKeywords = [...new Set((objective.match(/\b[A-Z][A-Za-z0-9+#-]{2,}\b/g) ?? []).filter((word) =>
    !/^(?:Find|Compare|Research|Identify|Include|Only|Prefer|Write|Create|Generate|Provide|Produce|Deliver|Extract|Read|Free|Beginner|Self|Excel|Markdown|XLSX|Class|Grade|ES6|At|Use|Supporting|Official|Primary|Minimum|Maximum|Exactly|URLs?|Links?|Sources?|Name|Provider|Cost|Pricing|Duration|Level|Pacing|Format|Suitability)$/i.test(word)))];
  // A narrow grammar covers supported mandatory constraints. Any residual
  // instruction stays unresolved rather than being discarded because a clause
  // also happens to mention a familiar entity or output format.
  for (const clause of objective.split(/[.;\n]/).filter((text) => /\b(?:must|required?|only include|exclude|without)\b/i.test(text))) {
    const residual = clause.replace(new RegExp(`\\b(?:${COMPARABLE_ENTITY_NOUNS})\\b`, "gi"), "")
      .split(/[^A-Za-z0-9_-]+/).filter((word) => word &&
        !topicKeywords.includes(word) &&
        !/^(?:a|an|the|that|are|is|be|all|each|every|for|include|required?|requires|only|must|of|with|in|and|to|at|least|exactly|one|two|three|four|five|distinct|different|unique|free|beginner|beginner-friendly|friendly|self-paced|access|supporting|evidence|official|primary|source|sources|pages?|links?|urls?|cost|pricing|duration|provider|prerequisites|license|excel|xlsx|markdown|workbook|report|output|format|comparison|find|compare|identify|verified|online|\d+)$/i.test(word));
    if (residual.length && !unsupportedRequirements.includes(clause.trim())) unsupportedRequirements.push(clause.trim());
  }

  return {
    minRequiredResults,
    maxRequestedResults,
    requireDistinctEntities,
    requireRetrievedSources,
    requireOfficialSources,
    mandatoryConstraints,
    preferredAttributes,
    requiredColumnsHints,
    unsupportedRequirements,
    requestedFormat,
    topicKeywords,
  };
}

function inspectSpreadsheetRows(params: {
  table: ExtractedArtifactTable;
  requirements: GenericObjectiveRequirements;
  retrievedUrls: Map<string, EvidenceLedgerEntry[]>;
  discoveryUrls: Set<string>;
  retrievedEntries: EvidenceLedgerEntry[];
  hasAnyWebSearchInRun: boolean;
  hasAnyReadWebpageInRun: boolean;
}): {
  entities: GenericDeliverableEntity[];
  duplicateEntityNames: string[];
  hasAnyEvidence: boolean;
} {
  const {
    table,
    requirements,
    discoveryUrls,
    retrievedEntries,
    hasAnyWebSearchInRun,
    hasAnyReadWebpageInRun,
  } = params;

  const headers = table.headers.map((h) => h.trim());
  const normHeaders = headers.map(normalizeToken);

  const entityColIdx = Math.max(
    0,
    normHeaders.findIndex((h) =>
      /\b(?:course|name|title|tool|framework|library|database|platform|product|service|option|provider|item|resource|model|vendor|solution)\b/.test(
        h
      )
    )
  );
  const providerColIdx = normHeaders.findIndex(
    (h, idx) =>
      idx !== entityColIdx && /\b(?:provider|organization|vendor|creator|platform|author)\b/.test(h)
  );
  const costColIdx = normHeaders.findIndex((h) =>
    /\b(?:cost|price|pricing|fee|tuition|tier|access)\b/.test(h)
  );
  const levelColIdx = normHeaders.findIndex((h) =>
    /\b(?:level|difficulty|audience|suitability|beginner)\b/.test(h)
  );
  const pacingColIdx = normHeaders.findIndex((h) =>
    /\b(?:pacing|schedule|format|delivery|mode)\b/.test(h)
  );
  const urlColIdx = normHeaders.findIndex((h) =>
    /\b(?:url|link|website|source|official)\b/.test(h)
  );

  const seenKeys = new Map<string, GenericDeliverableEntity>();
  const duplicateEntityNames: string[] = [];
  const entities: GenericDeliverableEntity[] = [];

  for (const row of table.rows) {
    const trimmedCells = row.map((c) => (c ?? "").trim());
    const nonEmptyCount = trimmedCells.filter((c) => c.length > 0).length;
    if (nonEmptyCount === 0) continue;

    const rawName = (trimmedCells[entityColIdx] ?? trimmedCells[0] ?? "").trim();
    if (!rawName || NON_ENTITY_ROW_PREFIX_RE.test(rawName)) {
      continue;
    }

    // Skip explanatory note rows that span 1 cell and read as prose sentences
    if (nonEmptyCount === 1 && rawName.length > 90) {
      continue;
    }

    const rowValuesByHeader: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      if (headers[i]) {
        rowValuesByHeader[headers[i]] = trimmedCells[i] ?? "";
      }
    }

    const normalizedKey = normalizeEntityKey(rawName);
    if (!normalizedKey) continue;

    if (seenKeys.has(normalizedKey)) {
      duplicateEntityNames.push(rawName);
      continue;
    }

    const citedUrls = extractUrlsFromStrings(trimmedCells);
    const providerVal = providerColIdx >= 0 ? trimmedCells[providerColIdx] ?? "" : "";
    const matchingEntries = entityEvidence(rawName, retrievedEntries).filter((entry) =>
      citedUrls.some((url) => canonicalizeUrl(url) === canonicalizeUrl(entry.sourceUrl ?? ""))
    );
    const hasRetrievedSourceEvidence = matchingEntries.length > 0 &&
      (!requirements.requireOfficialSources || hasPrimaryProviderSource(providerVal, matchingEntries));
    const isSnippetOnly = !hasRetrievedSourceEvidence && citedUrls.some((url) => discoveryUrls.has(canonicalizeUrl(url)));

    // Check mandatory constraints against row attributes
    const violatedConstraints: string[] = [];
    const missingAttributes: string[] = [];
    const rowBlob = trimmedCells.join(" | ").toLowerCase();
    for (const topic of requirements.topicKeywords) {
      if (!matchingEntries.some((entry) => normalizeEntityKey(entry.fullText ?? entry.excerpt).includes(normalizeEntityKey(topic)))) {
        missingAttributes.push(`Topic ${topic}: retrieved source relevance unverified`);
      }
    }

    for (const field of requirements.requiredColumnsHints) {
      const pattern = field === "Cost / Pricing" ? /cost|pric|fee/i
        : field === "Official URL / Link" ? /url|link|source/i : new RegExp(field, "i");
      const index = headers.findIndex((header) => pattern.test(header));
      const value = trimmedCells[index] ?? "";
      if (index < 0 || !value || /^(?:unknown|n\/a|tbd|-+)$/i.test(value)) missingAttributes.push(field);
      else if (!/url|link/i.test(field) && !matchingEntries.some((entry) =>
        normalizeEntityKey(entry.fullText ?? entry.excerpt).includes(normalizeEntityKey(value)))) {
        missingAttributes.push(`${field}: retrieved support is unverified`);
      }
    }

    for (const constraint of requirements.mandatoryConstraints) {
      if (constraint.kind === "cost_free") {
        const costText = (
          costColIdx >= 0 ? trimmedCells[costColIdx] ?? "" : ""
        ).toLowerCase();
        if (/\b(?:free trial|trial only|trial period)\b/i.test(costText)) missingAttributes.push("Free core access beyond a trial is unverified");
        if (costColIdx >= 0 && (!costText || /^(?:n\/a|-|unknown|tbd)$/i.test(costText))) {
          missingAttributes.push("Cost / Pricing");
        } else if (
          /\b(?:paid(?:\s+only)?|subscription\s+required|no\s+free|fee\s+required)\b/i.test(
            costText || rowBlob
          ) &&
          !/\bfree\b/i.test(costText || rowBlob)
        ) {
          violatedConstraints.push(
            `${rawName}: violates free-access requirement ("${trimmedCells[costColIdx] || "Paid"}")`
          );
        } else if (
          /\$\s*\d+/i.test(costText) &&
          !/\bfree\b/i.test(costText)
        ) {
          violatedConstraints.push(
            `${rawName}: lists priced tier ("${trimmedCells[costColIdx]}") without free core access`
          );
        }
      }

      if (constraint.kind === "level_beginner") {
        const levelText = (
          levelColIdx >= 0 ? trimmedCells[levelColIdx] ?? "" : ""
        ).toLowerCase();
        if (levelColIdx >= 0 && (!levelText || /^(?:n\/a|-|unknown|tbd)$/i.test(levelText))) {
          missingAttributes.push("Beginner Suitability / Level");
        } else if (
          /\b(?:advanced\s+only|expert\s+only|senior\s+only|intermediate\s+required)\b/i.test(
            levelText || rowBlob
          )
        ) {
          violatedConstraints.push(
            `${rawName}: level does not satisfy beginner requirement ("${trimmedCells[levelColIdx]}")`
          );
        }
      }

      if (constraint.kind === "pacing_self_paced") {
        const pacingText = (
          pacingColIdx >= 0 ? trimmedCells[pacingColIdx] ?? "" : ""
        ).toLowerCase();
        if (
          /\b(?:live[- ]only|fixed[- ]schedule\s+only|synchronous\s+only|cohort[- ]only)\b/i.test(
            pacingText || rowBlob
          ) &&
          !/\bself[- ]paced\b/i.test(pacingText || rowBlob)
        ) {
          violatedConstraints.push(
            `${rawName}: pacing is not self-paced ("${trimmedCells[pacingColIdx]}")`
          );
        }
      }
    }

    for (const constraint of requirements.mandatoryConstraints) {
      const positive = constraint.kind === "cost_free" ? /\bfree\b|\bno\s+(?:cost|fee)\b|^0(?:\.00)?(?:\s*[A-Z]{3})?$/i
        : constraint.kind === "level_beginner" ? /\bbeginners?\b|no (?:prior )?experience/i
        : /\bself[- ]paced\b|at your own pace/i;
      const value = constraint.kind === "cost_free" ? trimmedCells[costColIdx] ?? ""
        : constraint.kind === "level_beginner" ? trimmedCells[levelColIdx] ?? ""
        : `${trimmedCells[pacingColIdx] ?? ""} ${trimmedCells.join(" ")}`;
      if (!positive.test(value) || !matchingEntries.some((entry) => supportsAttribute(entry, rawName, positive))) {
        missingAttributes.push(`${constraint.label}: positive value and retrieved supporting evidence required`);
      }
    }

    if (
      urlColIdx >= 0 &&
      requirements.requireRetrievedSources &&
      citedUrls.length === 0
    ) {
      missingAttributes.push("Source URL");
    }

    // Treat source backing as unverified if web research ran without read_webpage retrieval when required
    const sourceMissingWhenRequired =
      requirements.requireRetrievedSources &&
      !hasRetrievedSourceEvidence &&
      (citedUrls.length > 0 || hasAnyWebSearchInRun || !hasAnyReadWebpageInRun);

    const entity: GenericDeliverableEntity = {
      rawName,
      normalizedKey,
      provider: providerVal || undefined,
      citedUrls,
      rowValuesByHeader,
      hasRetrievedSourceEvidence:
        hasRetrievedSourceEvidence && !sourceMissingWhenRequired,
      isSnippetOnly,
      violatedConstraints,
      missingAttributes,
    };

    seenKeys.set(normalizedKey, entity);
    entities.push(entity);
  }

  return {
    entities,
    duplicateEntityNames,
    hasAnyEvidence: retrievedEntries.length > 0,
  };
}

function inspectMarkdownEntities(params: {
  markdownText: string;
  requirements: GenericObjectiveRequirements;
  retrievedUrls: Map<string, EvidenceLedgerEntry[]>;
  discoveryUrls: Set<string>;
  retrievedEntries: EvidenceLedgerEntry[];
}): {
  entities: GenericDeliverableEntity[];
  duplicateEntityNames: string[];
} {
  const { markdownText, requirements, retrievedUrls, discoveryUrls, retrievedEntries } =
    params;
  const lines = markdownText.split(/\r?\n/);

  const candidateSections: Array<{ name: string; body: string }> = [];

  // 1. Check Markdown pipe tables first if present
  const tableRows: string[][] = [];
  let tableHeaders: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      if (tableHeaders.length === 0) {
        tableHeaders = cells;
      } else {
        tableRows.push(cells);
      }
    }
  }
  if (tableHeaders.length > 0 && tableRows.length > 0) {
    const tableRes = inspectSpreadsheetRows({
      table: { sheetName: "MarkdownTable", headers: tableHeaders, rows: tableRows },
      requirements,
      retrievedUrls,
      discoveryUrls,
      retrievedEntries,
      hasAnyWebSearchInRun: discoveryUrls.size > 0,
      hasAnyReadWebpageInRun: retrievedEntries.length > 0,
    });
    return {
      entities: tableRes.entities,
      duplicateEntityNames: tableRes.duplicateEntityNames,
    };
  }

  // 2. Otherwise inspect ## / ### sections or numbered item headings
  let currentHeading: string | null = null;
  let currentBody: string[] = [];
  const skipHeadingRe =
    /^(?:summary|overview|executive\s+summary|introduction|conclusion|methodology|sources|references|notes?|limitations?|unresolved|recommendations?)$/i;

  for (const line of lines) {
    const headingMatch = line.match(/^#{2,3}\s+(.+)$/);
    const numberedMatch = line.match(/^\d+\.\s+\*\*([^*]+)\*\*(.*)$/);
    if (headingMatch) {
      if (currentHeading && !skipHeadingRe.test(currentHeading)) {
        candidateSections.push({
          name: currentHeading,
          body: currentBody.join("\n"),
        });
      }
      currentHeading = headingMatch[1].replace(/^\d+[.)]\s*/, "").trim();
      currentBody = [];
    } else if (numberedMatch && !currentHeading) {
      candidateSections.push({
        name: numberedMatch[1].trim(),
        body: `${numberedMatch[1]} ${numberedMatch[2] ?? ""}`,
      });
    } else if (currentHeading) {
      currentBody.push(line);
    }
  }
  if (currentHeading && !skipHeadingRe.test(currentHeading)) {
    candidateSections.push({
      name: currentHeading,
      body: currentBody.join("\n"),
    });
  }

  const inspected = inspectSpreadsheetRows({
    table: { sheetName: "Markdown sections", headers: ["Name", "Provider", "Cost", "Level", "Pacing", "Source"],
      rows: candidateSections.map((sec) => [sec.name,
        sec.body.match(/provider\s*:\s*([^\n]+)/i)?.[1] ?? "",
        sec.body, sec.body, sec.body, sec.body]) },
    requirements, retrievedUrls, discoveryUrls, retrievedEntries,
    hasAnyWebSearchInRun: discoveryUrls.size > 0,
    hasAnyReadWebpageInRun: retrievedEntries.length > 0,
  });
  return { entities: inspected.entities, duplicateEntityNames: inspected.duplicateEntityNames };
}

export function extractClaimedEntityCountFromSummary(
  summary: string | undefined
): number | null {
  if (!summary || !summary.trim()) return null;
  const text = summary.trim();

  if (/\bboth\s+(?:courses?|tools?|frameworks?|libraries|platforms?|databases?|options?|providers?|resources?|services?|sources?|results?)\b/i.test(text)) {
    return 2;
  }

  const claimRe = new RegExp(
    `\\b(?:successfully\\s+|fully\\s+)?(?:researched|compared|verified|analyzed|evaluated|found|identified|covered|compiled|delivered|included)\\s+(?:at\\s+least\\s+)?(\\d+|two|three|four|five|six|seven|eight|nine|ten)\\s+${QUANTITY_ADJECTIVE_GAP}(?:${COMPARABLE_ENTITY_NOUNS})\\b`,
    "gi"
  );
  for (const m of text.matchAll(claimRe)) {
    const idx = m.index ?? 0;
    const prefix = text.slice(Math.max(0, idx - 24), idx);
    if (
      /\b(?:requested|required|missing|short\s+of|instead\s+of|fewer\s+than)\s*$/i.test(
        prefix
      )
    ) {
      continue;
    }
    const parsed = parseCountToken(m[1]);
    if (parsed !== null) return parsed;
  }

  return null;
}

export function evaluateGenericObjectiveDeliverable(params: {
  definition: AgentDefinition;
  userRequest?: string;
  ledger: readonly EvidenceLedgerEntry[];
  artifactResults: readonly ArtifactVerificationResult[];
  extractedContents: readonly ExtractedArtifactContent[];
  claimResults: readonly ClaimVerificationResult[];
  proposedSummary?: string;
}): GenericObjectiveEvaluationResult {
  const {
    definition,
    userRequest,
    ledger,
    artifactResults,
    extractedContents,
    proposedSummary,
  } = params;

  const requirements = extractGenericObjectiveRequirements({
    userRequest,
    successCriteria: definition.successCriteria,
    enabledTools: definition.enabledTools,
  });

  const retrievedUrls = new Map<string, EvidenceLedgerEntry[]>();
  const discoveryUrls = new Set<string>();
  const retrievedEntries: EvidenceLedgerEntry[] = [];

  for (const entry of ledger) {
    if (entry.category === "retrieved_source" && entry.sourceType === "webpage_extract") {
      retrievedEntries.push(entry);
      if (entry.sourceUrl) {
        const canon = canonicalizeUrl(entry.sourceUrl);
        retrievedUrls.set(canon, [...(retrievedUrls.get(canon) ?? []), entry]);
      }
    } else if (entry.category === "discovery_snippet" && entry.sourceUrl) {
      discoveryUrls.add(canonicalizeUrl(entry.sourceUrl));
    }
  }

  const expectedExt =
    definition.outputFormat.type === "spreadsheet" ? "xlsx" : "md";
  const targetArtifact = [...artifactResults].reverse().find(
    (a) => a.fileFormat === expectedExt && a.structuralValid && a.storageAvailable
  );
  const targetContent = targetArtifact
    ? extractedContents.find((c) => c.artifactId === targetArtifact.artifactId)
    : undefined;

  let inspectedEntities: GenericDeliverableEntity[] = [];
  let duplicateNames: string[] = [];

  if (targetContent) {
    if (targetContent.fileFormat === "xlsx" && targetContent.tables.length > 0) {
      const primaryTable =
        targetContent.tables.find(
          (t) =>
            t.rows.length > 0 &&
            !/^(?:methodology|notes|legend|summary)$/i.test(t.sheetName.trim())
        ) ?? targetContent.tables[0];

      const res = inspectSpreadsheetRows({
        table: primaryTable,
        requirements,
        retrievedUrls,
        discoveryUrls,
        retrievedEntries,
        hasAnyWebSearchInRun: discoveryUrls.size > 0,
        hasAnyReadWebpageInRun: retrievedEntries.length > 0,
      });
      inspectedEntities = res.entities;
      duplicateNames = res.duplicateEntityNames;
    } else if (targetContent.markdownText) {
      const res = inspectMarkdownEntities({
        markdownText: targetContent.markdownText,
        requirements,
        retrievedUrls,
        discoveryUrls,
        retrievedEntries,
      });
      inspectedEntities = res.entities;
      duplicateNames = res.duplicateEntityNames;
    }
  }

  // Filter which entities count as genuinely verified results toward quantity goals
  const countRequiresSource = requirements.requireRetrievedSources ||
    (requirements.minRequiredResults !== null && /\b(?:research|find|compare|evaluate|identify)\b/i.test(userRequest ?? ""));

  const qualifyingEntities = inspectedEntities.filter((entity) => {
    if (entity.violatedConstraints.length > 0 || entity.missingAttributes.length > 0) return false;
    if (countRequiresSource && !entity.hasRetrievedSourceEvidence) return false;
    return true;
  });

  const verifiedEntityCount = qualifyingEntities.length;
  const distinctRawEntityCount = inspectedEntities.length;

  // Build authentic entity & URL structured claims so Claims checked is non-zero and evidence-grounded
  const derivedClaims: StructuredClaim[] = [];
  inspectedEntities.forEach((entity, idx) => {
    const firstUrl = entity.citedUrls[0] ?? null;
    const canon = firstUrl ? canonicalizeUrl(firstUrl) : null;
    const matchedEntry = canon ? (retrievedUrls.get(canon) ?? [])[0] : undefined;
    derivedClaims.push({
      claimId: `deliverable_entity_${idx + 1}`,
      subject: entity.rawName,
      claimType: "deliverable_entity_source",
      claimedValue: firstUrl ?? entity.rawName,
      valueKind: firstUrl ? "url" : "text",
      sourceUrl: firstUrl,
      evidenceId: matchedEntry?.evidenceId,
      supportingExcerpt: matchedEntry
        ? matchedEntry.excerpt || entity.rawName
        : undefined,
    });
  });

  const criteria: CriterionEvaluationResult[] = [];
  const issues: VerificationIssue[] = [];

  for (const [index, clause] of requirements.unsupportedRequirements.entries()) {
    criteria.push({ criterionId: `objective_unresolved_${index + 1}`, description: clause, required: true,
      verificationMethod: "natural_language", evidenceReferences: [], status: "unverified",
      reason: `Mandatory requirement cannot be reliably evaluated by the supported verifier: ${clause}` });
  }
  if (requirements.requestedFormat) criteria.push({ criterionId: "objective_deliverable_format", description: "Original requested output format is preserved.", required: true,
    verificationMethod: "structural", evidenceReferences: targetArtifact ? [targetArtifact.artifactId] : [],
    status: targetArtifact?.fileFormat === requirements.requestedFormat ? "verified" : "unverified",
    reason: `Original request requires ${requirements.requestedFormat}; configured deliverable is ${expectedExt}.` });

  if (requirements.requiredColumnsHints.length > 0) {
    const missing = inspectedEntities.flatMap((entity) => entity.missingAttributes);
    criteria.push({ criterionId: "objective_required_fields", description: `Required result fields: ${requirements.requiredColumnsHints.join(", ")}.`, required: true,
      verificationMethod: "deterministic", evidenceReferences: targetArtifact ? [targetArtifact.artifactId] : [],
      status: inspectedEntities.length > 0 && missing.length === 0 ? "verified" : "unverified",
      reason: missing.length ? missing.join("; ") : inspectedEntities.length ? "Required values have retrieved supporting evidence." : "No identifiable result records." });
  }
  if (requirements.topicKeywords.length > 0 && inspectedEntities.length > 0 &&
    (requirements.minRequiredResults !== null || requirements.requireRetrievedSources || requirements.mandatoryConstraints.length > 0 || requirements.requiredColumnsHints.length > 0)) {
    const missing = inspectedEntities.flatMap((entity) => entity.missingAttributes.filter((attribute) => attribute.startsWith("Topic ")));
    criteria.push({ criterionId: "objective_topic_relevance", description: `Results concern ${requirements.topicKeywords.join(", ")}.`, required: true,
      verificationMethod: "deterministic", evidenceReferences: targetArtifact ? [targetArtifact.artifactId] : [],
      status: missing.length ? "unverified" : "verified", reason: missing.length ? missing.join("; ") : "Retrieved entity evidence includes the requested topic terms." });
  }

  // Criterion A: Requested distinct result quantity
  if (requirements.minRequiredResults !== null) {
    const met = verifiedEntityCount >= requirements.minRequiredResults && (requirements.maxRequestedResults === null || distinctRawEntityCount <= requirements.maxRequestedResults);
    const reason = met
      ? `Verified ${verifiedEntityCount} distinct evidence-backed result(s), meeting requested minimum (${requirements.minRequiredResults}).`
      : duplicateNames.length > 0 && distinctRawEntityCount < requirements.minRequiredResults
        ? `Only ${verifiedEntityCount} distinct verified result(s) confirmed (duplicate entries excluded: ${duplicateNames.join(", ")}); objective required at least ${requirements.minRequiredResults}.`
        : `Deliverable contains ${verifiedEntityCount} qualifying verified distinct result(s) (${distinctRawEntityCount} total unique row(s)), fewer than the required minimum of ${requirements.minRequiredResults}.`;

    criteria.push({
      criterionId: "objective_result_quantity",
      description: `Deliverable satisfies requested minimum of ${requirements.minRequiredResults} distinct verified result(s).`,
      required: true,
      verificationMethod: "deterministic",
      evidenceReferences: targetArtifact ? [targetArtifact.artifactId] : [],
      status: met ? "verified" : "unverified",
      reason,
    });

    if (!met) {
      issues.push({
        severity: "error",
        code: "OBJECTIVE_QUANTITY_UNMET",
        message: reason,
        targetId: targetArtifact?.artifactId,
      });
    }
  }

  if (requirements.maxRequestedResults !== null) {
    criteria.push({ criterionId: "objective_maximum_quantity", description: `At most ${requirements.maxRequestedResults} distinct results requested.`, required: true,
      verificationMethod: "deterministic", evidenceReferences: targetArtifact ? [targetArtifact.artifactId] : [],
      status: distinctRawEntityCount <= requirements.maxRequestedResults ? "verified" : "unverified",
      reason: `Deliverable contains ${distinctRawEntityCount} distinct results; upper bound is ${requirements.maxRequestedResults}.` });
  }

  // Criterion B: Source retrieval / primary evidence gate when required
  if (requirements.requireRetrievedSources) {
    const unbackedEntities = inspectedEntities.filter(
      (e) => !e.hasRetrievedSourceEvidence
    );
    const hasEntities = inspectedEntities.length > 0;
    const sourcesOk = hasEntities && unbackedEntities.length === 0;
    const reason = !hasEntities
      ? "Deliverable contains no identifiable entities to verify against retrieved sources."
      : sourcesOk
        ? `All ${inspectedEntities.length} deliverable entity/entities are backed by retrieved source evidence.`
        : `${unbackedEntities.length} entity/entities lack retrieved webpage source backing (${unbackedEntities.map((e) => e.rawName).join(", ")}).`;

    criteria.push({
      criterionId: "objective_retrieved_sources",
      description: "Listed results and official links are backed by retrieved source pages (not search snippets alone).",
      required: true,
      verificationMethod: "deterministic",
      evidenceReferences: retrievedEntries.map((e) => e.evidenceId),
      status: sourcesOk ? "verified" : "unverified",
      reason,
    });

    if (!sourcesOk) {
      issues.push({
        severity: "error",
        code: "OBJECTIVE_SOURCE_UNVERIFIED",
        message: reason,
        targetId: targetArtifact?.artifactId,
      });
    }
  }

  // Criterion C: Mandatory constraints (e.g. mandatory free access, beginner suitability, self-paced)
  if (requirements.mandatoryConstraints.length > 0) {
    const allViolations = inspectedEntities.flatMap((e) => e.violatedConstraints);
    const missingReqAttrs = inspectedEntities.flatMap((e) =>
      e.missingAttributes.map((attr) => `${e.rawName}: missing ${attr}`)
    );
    const ok = inspectedEntities.length > 0 && allViolations.length === 0 && missingReqAttrs.length === 0;
    const reason = ok
      ? `All ${inspectedEntities.length} result(s) satisfy mandatory criteria (${requirements.mandatoryConstraints.map((c) => c.label).join("; ")}).`
      : inspectedEntities.length === 0
        ? `No identifiable deliverable entities found to verify mandatory criteria (${requirements.mandatoryConstraints.map((c) => c.label).join("; ")}).`
        : [...allViolations, ...missingReqAttrs].join("; ");

    criteria.push({
      criterionId: "objective_mandatory_constraints",
      description: `Results satisfy mandatory requirements: ${requirements.mandatoryConstraints.map((c) => c.label).join(", ")}.`,
      required: true,
      verificationMethod: "deterministic",
      evidenceReferences: targetArtifact ? [targetArtifact.artifactId] : [],
      status: ok ? "verified" : "unverified",
      reason,
    });

    if (!ok) {
      issues.push({
        severity: "error",
        code: "OBJECTIVE_CONSTRAINT_VIOLATED",
        message: reason,
        targetId: targetArtifact?.artifactId,
      });
    }
  }

  // Criterion D (R2-07 / G10): Proposed summary consistency with verified counts
  const claimedCount = extractClaimedEntityCountFromSummary(proposedSummary);
  const summaryConsistent =
    claimedCount === null || claimedCount <= verifiedEntityCount;

  if (!summaryConsistent) {
    const msg = `Proposed completion summary claims ${claimedCount} result(s), but deliverable verification confirmed only ${verifiedEntityCount} valid distinct entity/entities.`;
    criteria.push({
      criterionId: "completion_summary_consistency",
      description: "Final summary result count matches actual verified deliverable entities.",
      required: true,
      verificationMethod: "deterministic",
      evidenceReferences: targetArtifact ? [targetArtifact.artifactId] : [],
      status: "contradicted",
      reason: msg,
    });
    issues.push({
      severity: "error",
      code: "SUMMARY_COUNT_MISMATCH",
      message: msg,
      targetId: targetArtifact?.artifactId,
    });
  }

  const artifactLabel = targetArtifact?.filename ?? "the generated deliverable";
  const authoritativeSummaryNote =
    requirements.minRequiredResults !== null &&
    verifiedEntityCount < requirements.minRequiredResults
      ? `Generated ${artifactLabel} containing ${verifiedEntityCount} verified distinct result(s) (${qualifyingEntities.map((e) => e.rawName).join(", ") || "none"}), below the ${requirements.minRequiredResults} requested by the objective.`
      : requirements.minRequiredResults === null && !requirements.requireRetrievedSources && requirements.mandatoryConstraints.length === 0
        ? `Generated and structurally verified ${artifactLabel}.`
        : `Verified ${verifiedEntityCount} distinct result(s) in ${artifactLabel}.`;

  return {
    requirements,
    verifiedEntityCount,
    distinctRawEntityCount,
    entities: inspectedEntities,
    derivedClaims,
    criteria,
    issues,
    summaryConsistent,
    authoritativeSummaryNote,
  };
}

export function buildAuthoritativeTerminalSummary(params: {
  proposedSummary?: string;
  terminalStatus: "completed" | "partially_completed" | "failed" | "stopped";
  objectiveEvaluation?: GenericObjectiveEvaluationResult | null;
  blockingReasons?: readonly string[];
  artifactNames?: readonly string[];
}): string {
  const {
    proposedSummary,
    terminalStatus,
    objectiveEvaluation,
    blockingReasons = [],
    artifactNames = [],
  } = params;

  if (terminalStatus === "completed") {
    if (
      objectiveEvaluation &&
      !objectiveEvaluation.summaryConsistent &&
      objectiveEvaluation.authoritativeSummaryNote
    ) {
      return objectiveEvaluation.authoritativeSummaryNote;
    }
    return (
      objectiveEvaluation?.authoritativeSummaryNote ||
      "Run completed and passed verification."
    );
  }

  if (terminalStatus === "partially_completed") {
    const parts: string[] = [];
    if (objectiveEvaluation) {
      parts.push(objectiveEvaluation.authoritativeSummaryNote);
    } else if (artifactNames.length > 0) {
      parts.push(`Preserved partial deliverable (${artifactNames.join(", ")}).`);
    }
    if (blockingReasons.length > 0) {
      parts.push(`Unresolved: ${[...new Set(blockingReasons)].join("; ")}`);
    }
    return parts.join(" ");
  }

  return (
    blockingReasons[0] ||
    proposedSummary?.trim() ||
    `Run finalized with status "${terminalStatus}".`
  );
}
