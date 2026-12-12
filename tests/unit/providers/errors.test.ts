import { describe, expect, it } from "vitest";
import {
  AIProviderError,
  normalizeProviderError,
  sanitizeProviderErrorMessage,
} from "@/providers/errors";

describe("provider error normalization", () => {
  it("redacts API keys and bearer tokens from error messages", () => {
    const sanitized = sanitizeProviderErrorMessage(
      "Failed with AIzaSyDummySecretKey1234567890123 and Bearer supersecret.token"
    );
    expect(sanitized).not.toContain("AIzaSyDummySecretKey1234567890123");
    expect(sanitized).not.toContain("supersecret.token");
    expect(sanitized).toContain("[REDACTED_KEY]");
    expect(sanitized).toContain("Bearer [REDACTED]");
  });

  it("maps 401/403 authentication errors as non-retryable AUTHENTICATION_ERROR", () => {
    const err = normalizeProviderError(
      { status: 401, message: "API key not valid. Please pass a valid API key." },
      { provider: "gemini", requestId: "req-auth" }
    );
    expect(err).toBeInstanceOf(AIProviderError);
    expect(err.code).toBe("AUTHENTICATION_ERROR");
    expect(err.retryable).toBe(false);
    expect(err.httpStatus).toBe(401);
  });

  it("distinguishes transient 429 RATE_LIMITED from QUOTA_EXCEEDED", () => {
    const rateLimited = normalizeProviderError(
      { status: 429, message: "Too many requests. Retry after 2s." },
      { provider: "gemini", requestId: "req-rl" }
    );
    expect(rateLimited.code).toBe("RATE_LIMITED");
    expect(rateLimited.retryable).toBe(true);
    expect(rateLimited.retryAfterMs).toBe(2000);

    const quotaExceeded = normalizeProviderError(
      {
        status: 429,
        message:
          "RESOURCE_EXHAUSTED: You exceeded your current quota, please check your plan and billing details.",
      },
      { provider: "gemini", requestId: "req-quota" }
    );
    expect(quotaExceeded.code).toBe("QUOTA_EXCEEDED");
    expect(quotaExceeded.retryable).toBe(false);
  });

  it("maps 404 model unavailable, 503 provider unavailable, timeout, and cancellation", () => {
    const missingModel = normalizeProviderError(
      { status: 404, message: "models/unknown-model is not found for api version" },
      { provider: "gemini", requestId: "req-404" }
    );
    expect(missingModel.code).toBe("MODEL_UNAVAILABLE");
    expect(missingModel.retryable).toBe(false);

    const unavailable = normalizeProviderError(
      { status: 503, message: "Service unavailable" },
      { provider: "gemini", requestId: "req-503" }
    );
    expect(unavailable.code).toBe("PROVIDER_UNAVAILABLE");
    expect(unavailable.retryable).toBe(true);

    const timeoutErr = normalizeProviderError(new Error("aborted"), {
      provider: "gemini",
      requestId: "req-timeout",
      timedOut: true,
    });
    expect(timeoutErr.code).toBe("REQUEST_TIMEOUT");

    const cancelErr = normalizeProviderError(new Error("aborted"), {
      provider: "gemini",
      requestId: "req-cancel",
      cancelled: true,
    });
    expect(cancelErr.code).toBe("REQUEST_CANCELLED");
    expect(cancelErr.retryable).toBe(false);
  });
});
