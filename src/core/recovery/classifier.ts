import { AIProviderError } from "@/providers/errors";
import { ToolError } from "@/tools/errors";

export const FAILURE_CATEGORIES = [
  "TRANSIENT_PROVIDER_FAILURE",
  "RATE_LIMITED",
  "QUOTA_EXCEEDED",
  "INVALID_MODEL_OUTPUT",
  "OUTPUT_TRUNCATED",
  "INVALID_TOOL_ARGUMENTS",
  "SOURCE_UNAVAILABLE",
  "TOOL_UNAVAILABLE",
  "REPEATED_ACTION",
  "CONTEXT_OVERFLOW",
  "EXECUTION_INTERRUPTED",
  "LEASE_EXPIRED",
  "ARTIFACT_RECONCILIATION_REQUIRED",
  "PERMISSION_DENIED",
  "BUDGET_EXHAUSTED",
  "UNKNOWN_FAILURE",
] as const;

export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

export interface ClassifiedFailure {
  category: FailureCategory;
  retryable: boolean;
  safeReason: string;
  retryAfterMs?: number | null;
}

export function classifyExecutionFailure(error: unknown): ClassifiedFailure {
  if (error instanceof AIProviderError) {
    switch (error.code) {
      case "RATE_LIMITED":
        return {
          category: "RATE_LIMITED",
          retryable: true,
          safeReason: error.message,
          retryAfterMs: error.retryAfterMs,
        };
      case "QUOTA_EXCEEDED":
        return {
          category: "QUOTA_EXCEEDED",
          retryable: false,
          safeReason: error.message,
          retryAfterMs: error.retryAfterMs,
        };
      case "PROVIDER_UNAVAILABLE":
      case "REQUEST_TIMEOUT":
        return {
          category: "TRANSIENT_PROVIDER_FAILURE",
          retryable: true,
          safeReason: error.message,
          retryAfterMs: error.retryAfterMs,
        };
      case "OUTPUT_TRUNCATED":
        // Distinct from malformed JSON or schema failure: the response stopped at
        // the provider output-token limit and must never be executed as-is.
        return {
          category: "OUTPUT_TRUNCATED",
          retryable: false,
          safeReason: error.message,
        };
      case "INVALID_MODEL_OUTPUT":
        return {
          category: "INVALID_MODEL_OUTPUT",
          retryable: true,
          safeReason: error.message,
        };
      case "AUTHENTICATION_ERROR":
      case "CONFIGURATION_ERROR":
      case "MODEL_UNAVAILABLE":
        return {
          category: "TOOL_UNAVAILABLE",
          retryable: false,
          safeReason: error.message,
        };
      case "CONTENT_BLOCKED":
      case "INVALID_REQUEST":
      case "REQUEST_CANCELLED":
        return {
          category: "PERMISSION_DENIED",
          retryable: false,
          safeReason: error.message,
        };
      default:
        return {
          category: "UNKNOWN_FAILURE",
          retryable: false,
          safeReason: error.message,
        };
    }
  }

  if (error instanceof ToolError) {
    switch (error.code) {
      case "INVALID_TOOL_INPUT":
      case "INVALID_TOOL_OUTPUT":
        return {
          category: "INVALID_TOOL_ARGUMENTS",
          retryable: false,
          safeReason: error.message,
        };
      case "PERMISSION_DENIED":
      case "TOOL_NOT_ALLOWED":
      case "APPROVAL_REQUIRED":
        return {
          category: "PERMISSION_DENIED",
          retryable: false,
          safeReason: error.message,
        };
      case "EXTRACTION_FAILED":
      case "EMPTY_RESULT":
        return {
          category: "SOURCE_UNAVAILABLE",
          retryable: false,
          safeReason: error.message,
        };
      case "TOOL_NOT_FOUND":
      case "CONFIGURATION_ERROR":
        return {
          category: "TOOL_UNAVAILABLE",
          retryable: false,
          safeReason: error.message,
        };
      case "QUOTA_EXCEEDED":
        return {
          category: "QUOTA_EXCEEDED",
          retryable: false,
          safeReason: error.message,
        };
      case "RATE_LIMITED":
        return {
          category: "RATE_LIMITED",
          retryable: true,
          safeReason: error.message,
        };
      case "TOOL_TIMEOUT":
      case "TOOL_CANCELLED":
      case "PROVIDER_UNAVAILABLE":
        return {
          category: "TRANSIENT_PROVIDER_FAILURE",
          retryable: true,
          safeReason: error.message,
        };
      case "ARTIFACT_STORAGE_ERROR":
        return {
          category: "ARTIFACT_RECONCILIATION_REQUIRED",
          retryable: false,
          safeReason: error.message,
        };
      case "PROVIDER_AUTHENTICATION_ERROR":
      case "UNKNOWN_TOOL_ERROR":
      default:
        return {
          category: "UNKNOWN_FAILURE",
          retryable: false,
          safeReason: error.message,
        };
    }
  }

  const msg = error instanceof Error ? error.message : String(error ?? "");
  if (/lease/i.test(msg)) {
    return {
      category: "LEASE_EXPIRED",
      retryable: true,
      safeReason: "Execution lease expired before completion.",
    };
  }
  if (/budget|quota|limit/i.test(msg)) {
    return {
      category: "BUDGET_EXHAUSTED",
      retryable: false,
      safeReason: msg.slice(0, 200),
    };
  }
  if (/overflow/i.test(msg)) {
    return {
      category: "CONTEXT_OVERFLOW",
      retryable: false,
      safeReason: msg.slice(0, 200),
    };
  }

  return {
    category: "UNKNOWN_FAILURE",
    retryable: false,
    safeReason: msg.slice(0, 200) || "Unexpected execution failure.",
  };
}
