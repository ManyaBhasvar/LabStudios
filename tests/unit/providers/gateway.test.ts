import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { parseGeminiConfig } from "@/lib/env/ai";
import { EnvironmentConfigurationError } from "@/lib/env/server";
import { AIProviderError } from "@/providers/errors";
import { createDefaultAIGateway } from "@/providers/gateway";
import type { GeminiSDKClient } from "@/providers/gemini";
import type { GenerateContentResponse } from "@google/genai";

function makeMockResponse(text: string, modelVersion = "gemini-3.8-flash"): GenerateContentResponse {
  return {
    candidates: [
      {
        finishReason: "STOP",
        content: {
          role: "model",
          parts: [{ text }],
        },
      },
    ],
    modelVersion,
    usageMetadata: {
      promptTokenCount: 12,
      candidatesTokenCount: 8,
      totalTokenCount: 20,
    },
  } as unknown as GenerateContentResponse;
}

describe("AI gateway and model registry", () => {
  it("validates Gemini environment config and throws on missing keys", () => {
    expect(() => parseGeminiConfig({})).toThrow(EnvironmentConfigurationError);
    expect(() =>
      parseGeminiConfig({ GEMINI_API_KEY: "test-key" })
    ).toThrow(/GEMINI_MODEL_ID/);

    const valid = parseGeminiConfig({
      GEMINI_API_KEY: "test-key",
      GEMINI_MODEL_ID: "gemini-3.8-flash",
    });
    expect(valid).toEqual({
      apiKey: "test-key",
      modelId: "gemini-3.8-flash",
    });
  });

  it("rejects unregistered providers without silently falling back", async () => {
    const gateway = createDefaultAIGateway({
      env: {
        GEMINI_API_KEY: "test-key",
        GEMINI_MODEL_ID: "gemini-3.8-flash",
      },
    });

    await expect(
      gateway.generateText({ input: "Hello" }, "nonexistent-provider")
    ).rejects.toMatchObject({
      code: "CONFIGURATION_ERROR",
    });

    expect(() => gateway.getConfiguredModelInfo("unknown")).toThrow(
      AIProviderError
    );
  });

  it("exposes configured model info and verifies structured capability via mock SDK", async () => {
    const generateContent = vi.fn(async () =>
      makeMockResponse('{"status":"ok"}')
    );
    const mockClient: GeminiSDKClient = {
      models: {
        generateContent,
        list: vi.fn(async () => {
          async function* iterate() {
            yield {
              name: "models/gemini-3.8-flash",
              displayName: "Gemini 3.8 Flash",
              supportedActions: ["generateContent"],
              inputTokenLimit: 1000000,
              outputTokenLimit: 65536,
              temperature: 1,
            };
          }
          return iterate() as unknown as ReturnType<
            GeminiSDKClient["models"]["list"]
          >;
        }),
      },
    };

    const gateway = createDefaultAIGateway({
      env: {
        GEMINI_API_KEY: "test-key",
        GEMINI_MODEL_ID: "gemini-3.8-flash",
      },
      geminiOptions: {
        clientFactory: () => mockClient,
      },
    });

    expect(gateway.getConfiguredModelInfo()).toEqual({
      provider: "gemini",
      modelId: "gemini-3.8-flash",
      status: "configured",
    });

    const verified = await gateway.verifyConfiguredModel();
    expect(verified.status).toBe("verified");
    expect(verified.capabilities.structuredOutput).toBe(true);
    expect(gateway.getConfiguredModelInfo().status).toBe("verified");

    const models = await gateway.listModels();
    expect(models).toHaveLength(1);
    expect(models[0]?.status).toBe("verified");

    const structured = await gateway.generateStructured({
      input: "Return a greeting",
      schema: z.object({ status: z.literal("ok") }).strict(),
    });
    expect(structured.data).toEqual({ status: "ok" });
  });
});
