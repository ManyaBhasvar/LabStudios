import type { ToolResultStatus } from "@/tools/types";

export const TOOL_ERROR_CODES = [
  "CONFIGURATION_ERROR",
  "TOOL_NOT_FOUND",
  "INVALID_TOOL_INPUT",
  "TOOL_NOT_ALLOWED",
  "PERMISSION_DENIED",
  "APPROVAL_REQUIRED",
  "PROVIDER_AUTHENTICATION_ERROR",
  "RATE_LIMITED",
  "QUOTA_EXCEEDED",
  "PROVIDER_UNAVAILABLE",
  "EXTRACTION_FAILED",
  "EMPTY_RESULT",
  "TOOL_TIMEOUT",
  "TOOL_CANCELLED",
  "INVALID_TOOL_OUTPUT",
  "ARTIFACT_STORAGE_ERROR",
  "UNKNOWN_TOOL_ERROR",
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

export interface ToolErrorOptions {
  code: ToolErrorCode;
  message: string;
  retryable: boolean;
  toolId: string;
  invocationId: string;
  httpStatus?: number | null;
  retryAfterMs?: number | null;
}

export class ToolError extends Error {
  readonly code: ToolErrorCode;
  readonly retryable: boolean;
  readonly toolId: string;
  readonly invocationId: string;
  readonly httpStatus: number | null;
  readonly retryAfterMs: number | null;

  constructor(options: ToolErrorOptions) {
    super(options.message);
    this.name = "ToolError";
    this.code = options.code;
    this.retryable = options.retryable;
    this.toolId = options.toolId;
    this.invocationId = options.invocationId;
    this.httpStatus = options.httpStatus ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}

export function sanitizeToolErrorMessage(message: string): string {
  return message
    .replace(/tvly-[A-Za-z0-9_-]{8,}/gi, "[REDACTED_KEY]")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED_KEY]")
    .replace(/sb_secret_[A-Za-z0-9_-]{8,}/gi, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/(api[_-]?key|token|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 300);
}

export function mapToolErrorToResultStatus(
  code: ToolErrorCode
): ToolResultStatus {
  switch (code) {
    case "INVALID_TOOL_INPUT":
      return "invalid_input";
    case "TOOL_NOT_ALLOWED":
    case "PERMISSION_DENIED":
      return "permission_denied";
    case "APPROVAL_REQUIRED":
      return "approval_required";
    case "RATE_LIMITED":
    case "PROVIDER_UNAVAILABLE":
      return "temporary_failure";
    case "TOOL_TIMEOUT":
      return "timeout";
    case "TOOL_CANCELLED":
      return "cancelled";
    case "INVALID_TOOL_OUTPUT":
      return "invalid_output";
    default:
      return "permanent_failure";
  }
}

export function normalizeToolError(
  error: unknown,
  context: {
    toolId: string;
    invocationId: string;
    timedOut?: boolean;
    cancelled?: boolean;
  }
): ToolError {
  if (context.cancelled) {
    return new ToolError({
      code: "TOOL_CANCELLED",
      message: "Tool execution was cancelled.",
      retryable: false,
      toolId: context.toolId,
      invocationId: context.invocationId,
    });
  }

  if (context.timedOut) {
    return new ToolError({
      code: "TOOL_TIMEOUT",
      message: "Tool execution exceeded its bounded timeout.",
      retryable: true,
      toolId: context.toolId,
      invocationId: context.invocationId,
      httpStatus: 504,
    });
  }

  if (error instanceof ToolError) {
    return error;
  }

  const errObj =
    typeof error === "object" && error !== null
      ? (error as { name?: string; message?: string; status?: number })
      : {};
  const rawMessage =
    typeof errObj.message === "string"
      ? errObj.message
      : error instanceof Error
        ? error.message
        : "";
  const status = typeof errObj.status === "number" ? errObj.status : null;

  if (
    errObj.name === "AbortError" ||
    /aborted|cancelled|canceled/i.test(rawMessage)
  ) {
    return new ToolError({
      code: "TOOL_CANCELLED",
      message: "Tool execution was cancelled.",
      retryable: false,
      toolId: context.toolId,
      invocationId: context.invocationId,
    });
  }

  if (status === 401 || status === 403 || /unauthorized|invalid api key/i.test(rawMessage)) {
    return new ToolError({
      code: "PROVIDER_AUTHENTICATION_ERROR",
      message: "Research provider authentication failed. Check server credentials.",
      retryable: false,
      toolId: context.toolId,
      invocationId: context.invocationId,
      httpStatus: status ?? 401,
    });
  }

  if (status === 429 || /rate[_\s]?limit|too many requests|quota/i.test(rawMessage)) {
    if (/quota|exceeded.*plan|credit|limit reached|usage limit/i.test(rawMessage)) {
      return new ToolError({
        code: "QUOTA_EXCEEDED",
        message: "Research provider quota has been exhausted.",
        retryable: false,
        toolId: context.toolId,
        invocationId: context.invocationId,
        httpStatus: status ?? 429,
      });
    }
    return new ToolError({
      code: "RATE_LIMITED",
      message: "Research provider rate limit reached. Retry after backoff.",
      retryable: true,
      toolId: context.toolId,
      invocationId: context.invocationId,
      httpStatus: status ?? 429,
    });
  }

  if (status === 408 || status === 504 || /timeout|timed out|ETIMEDOUT/i.test(rawMessage)) {
    return new ToolError({
      code: "TOOL_TIMEOUT",
      message: "Tool execution timed out.",
      retryable: true,
      toolId: context.toolId,
      invocationId: context.invocationId,
      httpStatus: status ?? 504,
    });
  }

  if (
    (status !== null && status >= 500) ||
    /fetch failed|econnreset|econnrefused|enotfound|network|unavailable/i.test(
      rawMessage
    )
  ) {
    return new ToolError({
      code: "PROVIDER_UNAVAILABLE",
      message: "External tool provider is temporarily unavailable.",
      retryable: true,
      toolId: context.toolId,
      invocationId: context.invocationId,
      httpStatus: status ?? 503,
    });
  }

  return new ToolError({
    code: "UNKNOWN_TOOL_ERROR",
    message:
      rawMessage.length > 0
        ? `Tool error: ${sanitizeToolErrorMessage(rawMessage)}`
        : "An unexpected tool error occurred.",
    retryable: false,
    toolId: context.toolId,
    invocationId: context.invocationId,
    httpStatus: status,
  });
}
