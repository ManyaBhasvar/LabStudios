import type { AIProviderId } from "@/providers/types";

export const AI_PROVIDER_ERROR_CODES = [
  "CONFIGURATION_ERROR",
  "AUTHENTICATION_ERROR",
  "MODEL_UNAVAILABLE",
  "INVALID_REQUEST",
  "RATE_LIMITED",
  "QUOTA_EXCEEDED",
  "PROVIDER_UNAVAILABLE",
  "REQUEST_TIMEOUT",
  "REQUEST_CANCELLED",
  "INVALID_MODEL_OUTPUT",
  "CONTENT_BLOCKED",
  "OUTPUT_TRUNCATED",
  "UNKNOWN_PROVIDER_ERROR",
] as const;

export type AIProviderErrorCode = (typeof AI_PROVIDER_ERROR_CODES)[number];

export interface AIProviderErrorOptions {
  code: AIProviderErrorCode;
  message: string;
  retryable: boolean;
  provider: AIProviderId;
  httpStatus?: number | null;
  retryAfterMs?: number | null;
  requestId: string;
}

export class AIProviderError extends Error {
  readonly code: AIProviderErrorCode;
  readonly retryable: boolean;
  readonly provider: AIProviderId;
  readonly httpStatus: number | null;
  readonly retryAfterMs: number | null;
  readonly requestId: string;

  constructor(options: AIProviderErrorOptions) {
    super(options.message);
    this.name = "AIProviderError";
    this.code = options.code;
    this.retryable = options.retryable;
    this.provider = options.provider;
    this.httpStatus = options.httpStatus ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.requestId = options.requestId;
  }
}

export function sanitizeProviderErrorMessage(message: string): string {
  return message
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/(api[_-]?key|token|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 300);
}

function parseRetryAfterMs(rawMessage: string): number | null {
  const secMatch = rawMessage.match(/retry\s*(?:after|in)\s*(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) {
    const seconds = Number(secMatch[1]);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.round(seconds * 1000), 60_000);
    }
  }
  return null;
}

function isQuotaExhaustedEvidence(message: string): boolean {
  return /quota\s*exceeded|exceeded\s+your\s+current\s+quota|billing|daily\s+limit|limit:\s*0|insufficient\s+quota|QuotaFailure|free_tier/i.test(
    message
  );
}

interface UpstreamErrorShape {
  name?: string;
  message?: string;
  status?: number;
  code?: string | number;
}

export function normalizeProviderError(
  error: unknown,
  context: {
    provider: AIProviderId;
    requestId: string;
    timedOut?: boolean;
    cancelled?: boolean;
  }
): AIProviderError {
  if (context.cancelled) {
    return new AIProviderError({
      code: "REQUEST_CANCELLED",
      message: "AI provider request was cancelled.",
      retryable: false,
      provider: context.provider,
      requestId: context.requestId,
    });
  }

  if (context.timedOut) {
    return new AIProviderError({
      code: "REQUEST_TIMEOUT",
      message: "AI provider request exceeded its timeout.",
      retryable: true,
      provider: context.provider,
      httpStatus: 504,
      requestId: context.requestId,
    });
  }

  if (error instanceof AIProviderError) {
    return error;
  }

  const errObj =
    typeof error === "object" && error !== null
      ? (error as UpstreamErrorShape)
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
    return new AIProviderError({
      code: "REQUEST_CANCELLED",
      message: "AI provider request was cancelled.",
      retryable: false,
      provider: context.provider,
      requestId: context.requestId,
    });
  }

  if (status === 401 || status === 403 || /api[_\s]?key.*invalid|permission[_\s]?denied|unauthenticated/i.test(rawMessage)) {
    return new AIProviderError({
      code: "AUTHENTICATION_ERROR",
      message: "AI provider authentication failed. Verify server credentials.",
      retryable: false,
      provider: context.provider,
      httpStatus: status ?? 401,
      requestId: context.requestId,
    });
  }

  if (status === 404 || /model.*not found|unsupported model|is not found for api version/i.test(rawMessage)) {
    return new AIProviderError({
      code: "MODEL_UNAVAILABLE",
      message: "Requested AI model is unavailable or not supported.",
      retryable: false,
      provider: context.provider,
      httpStatus: status ?? 404,
      requestId: context.requestId,
    });
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|rate[_\s]?limit|too many requests|quota/i.test(rawMessage)) {
    if (isQuotaExhaustedEvidence(rawMessage)) {
      return new AIProviderError({
        code: "QUOTA_EXCEEDED",
        message: "AI provider quota has been exhausted.",
        retryable: false,
        provider: context.provider,
        httpStatus: status ?? 429,
        retryAfterMs: parseRetryAfterMs(rawMessage),
        requestId: context.requestId,
      });
    }

    return new AIProviderError({
      code: "RATE_LIMITED",
      message: "AI provider rate limit reached. Retry after backoff.",
      retryable: true,
      provider: context.provider,
      httpStatus: status ?? 429,
      retryAfterMs: parseRetryAfterMs(rawMessage),
      requestId: context.requestId,
    });
  }

  if (status === 400 || /invalid[_\s]?argument|bad request/i.test(rawMessage)) {
    return new AIProviderError({
      code: "INVALID_REQUEST",
      message: "AI provider rejected the request configuration or payload.",
      retryable: false,
      provider: context.provider,
      httpStatus: status ?? 400,
      requestId: context.requestId,
    });
  }

  if (status === 408 || status === 504 || /timeout|timed out|ETIMEDOUT/i.test(rawMessage)) {
    return new AIProviderError({
      code: "REQUEST_TIMEOUT",
      message: "AI provider request timed out.",
      retryable: true,
      provider: context.provider,
      httpStatus: status ?? 504,
      requestId: context.requestId,
    });
  }

  if (
    (status !== null && status >= 500) ||
    /unavailable|overloaded|fetch failed|econnreset|econnrefused|enotfound|network/i.test(
      rawMessage
    )
  ) {
    return new AIProviderError({
      code: "PROVIDER_UNAVAILABLE",
      message: "AI provider service is temporarily unavailable.",
      retryable: true,
      provider: context.provider,
      httpStatus: status ?? 503,
      requestId: context.requestId,
    });
  }

  return new AIProviderError({
    code: "UNKNOWN_PROVIDER_ERROR",
    message:
      rawMessage.length > 0
        ? `AI provider error: ${sanitizeProviderErrorMessage(rawMessage)}`
        : "An unknown AI provider error occurred.",
    retryable: false,
    provider: context.provider,
    httpStatus: status,
    requestId: context.requestId,
  });
}
