const CHARS_PER_ESTIMATED_TOKEN = 4;

/**
 * Lightweight deterministic token estimator.
 * Values are estimates for context budgeting and telemetry, never claimed as exact provider billing counts.
 */
export function estimateTextTokens(text: string): number {
  if (!text) {
    return 0;
  }
  return Math.ceil(text.length / CHARS_PER_ESTIMATED_TOKEN);
}

export function estimateJsonTokens(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }
  if (typeof value === "string") {
    return estimateTextTokens(value);
  }
  try {
    return estimateTextTokens(JSON.stringify(value));
  } catch {
    return 0;
  }
}
