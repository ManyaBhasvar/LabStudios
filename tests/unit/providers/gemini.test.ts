import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { GenerateContentResponse } from "@google/genai";
import { AIProviderError } from "@/providers/errors";
import { GeminiProvider, type GeminiSDKClient } from "@/providers/gemini";

function makeResponse(overrides: Record<string, unknown>): GenerateContentResponse {
  return overrides as unknown as GenerateContentResponse;
}

function createProviderWithMock(
  generateContentImpl: GeminiSDKClient["models"]["generateContent"],
  envOverrides?: Record<string, string | undefined>
): GeminiProvider {
  return new GeminiProvider({
    env: envOverrides ?? {
      GEMINI_API_KEY: "test-gemini-key",
      GEMINI_MODEL_ID: "gemini-3.8-flash",
    },
    baseBackoffMs: 20,
    randomFn: () => 0,
    clientFactory: () => ({
      models: {
        generateContent: generateContentImpl,
        list: vi.fn(),
      },
    }),
  });
}

describe("GeminiProvider", () => {
  it("fails with CONFIGURATION_ERROR when Gemini credentials are missing", async () => {
    const provider = createProviderWithMock(vi.fn(), {});
    await expect(provider.generateText({ input: "Hi" })).rejects.toMatchObject({
      code: "CONFIGURATION_ERROR",
      retryable: false,
    });
  });

  it("normalizes text generation, disables SDK retries, and maps usage metadata", async () => {
    const mockGenerate = vi.fn(async () =>
      makeResponse({
        modelVersion: "gemini-3.8-flash",
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: "Hello from Gemini." }] },
          },
        ],
        usageMetadata: {
          promptTokenCount: 15,
          candidatesTokenCount: 5,
          totalTokenCount: 20,
          thoughtsTokenCount: 2,
        },
      })
    );

    const provider = createProviderWithMock(mockGenerate);
    const result = await provider.generateText({
      systemInstruction: "Be helpful",
      messages: [{ role: "user", content: "Previous question" }],
      input: "Say hello",
      temperature: 0.3,
      maxOutputTokens: 128,
      requestId: "req-text-1",
    });

    expect(result).toMatchObject({
      provider: "gemini",
      modelId: "gemini-3.8-flash",
      data: "Hello from Gemini.",
      finishReason: "stop",
      requestId: "req-text-1",
      attemptCount: 1,
      usage: {
        inputTokens: 15,
        outputTokens: 5,
        totalTokens: 20,
        thoughtsTokens: 2,
      },
    });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    const passedParams = (mockGenerate.mock.calls[0] as unknown[])[0] as {
      config?: { httpOptions?: { retryOptions?: { attempts?: number } } };
    };
    expect(passedParams.config?.httpOptions?.retryOptions?.attempts).toBe(1);
  });

  it("returns null usage when provider omits usageMetadata", async () => {
    const provider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: "OK" }] },
          },
        ],
      })
    );

    const result = await provider.generateText({ input: "Ping" });
    expect(result.usage).toBeNull();
  });

  it("validates structured JSON output and rejects malformed, missing-field, or schema-invalid JSON", async () => {
    const schema = z
      .object({
        title: z.string().min(1),
        count: z.number().int().min(1),
      })
      .strict();

    const validProvider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              role: "model",
              parts: [{ text: '{"title":"Scholarships","count":3}' }],
            },
          },
        ],
      })
    );
    const validRes = await validProvider.generateStructured({
      input: "Generate JSON",
      schema,
    });
    expect(validRes.data).toEqual({ title: "Scholarships", count: 3 });

    const malformedProvider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: "{bad json" }] },
          },
        ],
      })
    );
    await expect(
      malformedProvider.generateStructured({ input: "Generate JSON", schema })
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });

    const missingFieldProvider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: '{"title":"Only title"}' }] },
          },
        ],
      })
    );
    await expect(
      missingFieldProvider.generateStructured({ input: "Generate JSON", schema })
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });

    const invalidTypeProvider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              role: "model",
              parts: [{ text: '{"title":"Valid","count":"three"}' }],
            },
          },
        ],
      })
    );
    await expect(
      invalidTypeProvider.generateStructured({ input: "Generate JSON", schema })
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("explicitly rejects empty, truncated (MAX_TOKENS), and blocked responses", async () => {
    const emptyProvider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: "   " }] },
          },
        ],
      })
    );
    await expect(emptyProvider.generateText({ input: "Hi" })).rejects.toMatchObject({
      code: "INVALID_MODEL_OUTPUT",
    });

    const truncatedProvider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "MAX_TOKENS",
            content: { role: "model", parts: [{ text: "Partial..." }] },
          },
        ],
      })
    );
    await expect(
      truncatedProvider.generateText({ input: "Hi" })
    ).rejects.toMatchObject({
      code: "OUTPUT_TRUNCATED",
    });

    const safetyProvider = createProviderWithMock(async () =>
      makeResponse({
        candidates: [
          {
            finishReason: "SAFETY",
            content: { role: "model", parts: [] },
          },
        ],
      })
    );
    await expect(safetyProvider.generateText({ input: "Hi" })).rejects.toMatchObject({
      code: "CONTENT_BLOCKED",
    });

    const promptBlockedProvider = createProviderWithMock(async () =>
      makeResponse({
        promptFeedback: { blockReason: "SAFETY" },
      })
    );
    await expect(
      promptBlockedProvider.generateText({ input: "Hi" })
    ).rejects.toMatchObject({
      code: "CONTENT_BLOCKED",
    });
  });

  it("retries transient failures once, enforces retry limit, and never retries quota/auth errors", async () => {
    let transientCalls = 0;
    const recoveringProvider = createProviderWithMock(async () => {
      transientCalls += 1;
      if (transientCalls === 1) {
        throw Object.assign(new Error("Service unavailable"), { status: 503 });
      }
      return makeResponse({
        candidates: [
          {
            finishReason: "STOP",
            content: { role: "model", parts: [{ text: "Recovered" }] },
          },
        ],
      });
    });

    const recovered = await recoveringProvider.generateText({ input: "Hi" });
    expect(recovered.data).toBe("Recovered");
    expect(recovered.attemptCount).toBe(2);
    expect(transientCalls).toBe(2);

    let alwaysFailingCalls = 0;
    const always503Provider = createProviderWithMock(async () => {
      alwaysFailingCalls += 1;
      throw Object.assign(new Error("Service unavailable"), { status: 503 });
    });
    await expect(
      always503Provider.generateText({ input: "Hi" })
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(alwaysFailingCalls).toBe(2);

    let quotaCalls = 0;
    const quotaProvider = createProviderWithMock(async () => {
      quotaCalls += 1;
      throw Object.assign(
        new Error("RESOURCE_EXHAUSTED: exceeded your current quota"),
        { status: 429 }
      );
    });
    await expect(quotaProvider.generateText({ input: "Hi" })).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
      retryable: false,
    });
    expect(quotaCalls).toBe(1);

    let authCalls = 0;
    const authProvider = createProviderWithMock(async () => {
      authCalls += 1;
      throw Object.assign(new Error("API key not valid"), { status: 401 });
    });
    await expect(authProvider.generateText({ input: "Hi" })).rejects.toMatchObject({
      code: "AUTHENTICATION_ERROR",
      retryable: false,
    });
    expect(authCalls).toBe(1);
  });

  it("enforces bounded request timeouts and distinguishes caller cancellation (including during backoff)", async () => {
    const slowProvider = createProviderWithMock(
      async ({ config }) =>
        new Promise((_resolve, reject) => {
          config?.abortSignal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })
    );

    await expect(
      slowProvider.generateText({ input: "Slow request", timeoutMs: 120 })
    ).rejects.toMatchObject({
      code: "REQUEST_TIMEOUT",
    });

    const preAbortedController = new AbortController();
    preAbortedController.abort();
    const neverCalled = vi.fn();
    const preCancelProvider = createProviderWithMock(neverCalled);
    await expect(
      preCancelProvider.generateText({
        input: "Never runs",
        abortSignal: preAbortedController.signal,
      })
    ).rejects.toMatchObject({
      code: "REQUEST_CANCELLED",
    });
    expect(neverCalled).not.toHaveBeenCalled();

    const midController = new AbortController();
    let backoffAttempts = 0;
    const backoffCancelProvider = new GeminiProvider({
      env: {
        GEMINI_API_KEY: "test-gemini-key",
        GEMINI_MODEL_ID: "gemini-3.8-flash",
      },
      baseBackoffMs: 500,
      randomFn: () => 0,
      clientFactory: () => ({
        models: {
          generateContent: async () => {
            backoffAttempts += 1;
            setTimeout(() => midController.abort(), 30);
            throw Object.assign(new Error("Rate limit"), { status: 429 });
          },
          list: vi.fn(),
        },
      }),
    });

    try {
      await backoffCancelProvider.generateText({
        input: "Cancel during backoff",
        abortSignal: midController.signal,
        timeoutMs: 5000,
      });
      expect.unreachable("Expected cancellation error");
    } catch (err) {
      expect(err).toBeInstanceOf(AIProviderError);
      expect((err as AIProviderError).code).toBe("REQUEST_CANCELLED");
      expect(backoffAttempts).toBe(1);
    }
  });
});
