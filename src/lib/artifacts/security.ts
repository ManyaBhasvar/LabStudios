const DANGEROUS_FORMULA_PREFIX_RE = /^[=+\-@]/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

export function sanitizeArtifactFilename(
  rawFilename: string,
  expectedExtension: ".xlsx" | ".md",
  fallbackStem: string
): string {
  const withoutNulls = rawFilename.replace(/\0/g, "").trim();
  // Strip any path segments so traversal sequences cannot survive.
  const baseName = withoutNulls.split(/[\\/]+/).pop() ?? "";
  const strippedExt = baseName.replace(/\.(xlsx|md)$/i, "");
  const cleanedStem = strippedExt
    .replace(/\.\./g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 80);

  const finalStem = cleanedStem.length > 0 ? cleanedStem : fallbackStem;
  return `${finalStem}${expectedExtension}`;
}

export function buildPrivateArtifactStoragePath(
  ownerId: string,
  runId: string,
  invocationId: string,
  safeFilename: string
): string {
  const cleanOwner = ownerId.replace(/[^a-fA-F0-9-]/g, "");
  const cleanRun = runId.replace(/[^a-fA-F0-9-]/g, "");
  const cleanInvocation = invocationId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return `owners/${cleanOwner}/runs/${cleanRun}/${cleanInvocation}-${safeFilename}`;
}

export function sanitizeSpreadsheetCellValue(
  value: string | number | boolean | null
): string | number | boolean | null {
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    if (typeof value === "number" && !Number.isFinite(value)) {
      return null;
    }
    return value;
  }

  // Remove null bytes and dangerous control characters while preserving normal newlines/tabs if internal.
  const withoutNulls = value.replace(/\0/g, "");
  const trimmedLeadingWhitespaceAndControls = withoutNulls.replace(
    /^[\s\u0000-\u001F\u007F]+/,
    ""
  );

  // Neutralize formula injection (=, +, -, @) including tab/newline/space-prefixed bypasses.
  if (
    DANGEROUS_FORMULA_PREFIX_RE.test(trimmedLeadingWhitespaceAndControls) ||
    /^[\t\r\n]/.test(withoutNulls)
  ) {
    return `'${withoutNulls.replace(CONTROL_CHARS_RE, " ")}`;
  }

  return withoutNulls;
}
