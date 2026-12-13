import crypto from "node:crypto";
import type { RunTaskState } from "@/core/harness/types";
import type { EvidenceRecord } from "@/types/evidence";

const VOLATILE_ARG_KEYS = new Set([
  "invocationId",
  "idempotencyKey",
  "timestamp",
  "requestedAt",
]);

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    return value.trim().replace(/\s+/g, " ");
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sortedKeys = Object.keys(obj)
      .filter((k) => !VOLATILE_ARG_KEYS.has(k))
      .sort();
    const out: Record<string, unknown> = {};
    for (const k of sortedKeys) {
      out[k] = canonicalizeValue(obj[k]);
    }
    return out;
  }
  return value;
}

export function canonicalizeArguments(
  args: Record<string, unknown>
): string {
  return JSON.stringify(canonicalizeValue(args));
}

/**
 * Computes a deterministic fingerprint for a tool invocation based on its tool ID
 * and canonicalized arguments (independent of JSON key order or whitespace).
 */
export function computeActionFingerprint(
  toolName: string,
  args: Record<string, unknown>
): string {
  const canonical = canonicalizeArguments(args);
  const digest = crypto
    .createHash("sha256")
    .update(`${toolName}:${canonical}`)
    .digest("hex")
    .slice(0, 20);
  return `${toolName}:${digest}`;
}

const SEARCH_STOPWORDS = new Set([
  "a",
  "about",
  "an",
  "and",
  "best",
  "compare",
  "details",
  "find",
  "for",
  "friendly",
  "good",
  "in",
  "info",
  "information",
  "list",
  "me",
  "of",
  "on",
  "option",
  "options",
  "please",
  "search",
  "some",
  "the",
  "to",
  "top",
  "with",
]);

function stemSearchToken(token: string): string {
  if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

/**
 * Normalizes a search query into a semantic intent key so equivalent wording
 * can be compared without blocking genuinely different research requests.
 * The key is order-independent and ignores filler words.
 */
export function computeSearchQueryKey(query: string): string {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(
      (token) =>
        token.length > 1 &&
        !SEARCH_STOPWORDS.has(token) &&
        !/^(?:one|two|three|four|five|at|least|exactly)$/.test(token)
    )
    .map(stemSearchToken);
  return Array.from(new Set(tokens)).sort().join(" ");
}

export function computeEvidenceHash(ev: Pick<EvidenceRecord, "source_url" | "excerpt">): string {
  const payload = `${(ev.source_url ?? "").trim().toLowerCase()}::${ev.excerpt.trim().slice(0, 1000)}`;
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

/**
 * Computes a compact digest of relevant execution state so legitimate retries after
 * new user input, new evidence, or new artifacts are distinguishable from stale loops.
 */
export function computeExecutionStateDigest(params: {
  taskState: RunTaskState;
  evidenceCount: number;
  artifactCount: number;
}): string {
  const { taskState, evidenceCount, artifactCount } = params;
  const payload = {
    userInputsCount: taskState.userInputs.length,
    lastUserInput:
      taskState.userInputs[taskState.userInputs.length - 1]?.answer.slice(0, 120) ?? "",
    evidenceHashes: (taskState.knownEvidenceHashes ?? []).slice(-12),
    evidenceCount,
    artifactIds: taskState.generatedArtifactIds,
    artifactCount,
    planStepCount: taskState.plan?.steps.length ?? 0,
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
    .slice(0, 16);
}
