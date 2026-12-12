import "server-only";
import {
  FinishReason,
  GoogleGenAI,
  type Content,
  type GenerateContentConfig,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Model,
  type Pager,
} from "@google/genai";
import { parseGeminiConfig } from "@/lib/env/ai";
import { EnvironmentConfigurationError } from "@/lib/env/server";
import { AIProviderError } from "@/providers/errors";
import { executeWithTimeoutAndRetry } from "@/providers/resilience";
import {
  validateAIRequestInput,
  zodSchemaToProviderJsonSchema,
} from "@/providers/schemas";
import type {
  AIFinishReason,
  AIModelDescriptor,
  AIProvider,
  AIRequest,
  AIResponse,
  AIUsageMetadata,
  StructuredAIRequest,
} from "@/providers/types";

export interface GeminiSDKClient {
  models: {
    generateContent: (
      params: GenerateContentParameters
    ) => Promise<GenerateContentResponse>;
    list: () => Promise<Pager<Model>>;
  };
}

export interface GeminiProviderOptions {
  apiKey?: string;
  defaultModelId?: string;
  clientFactory?: (apiKey: string) => GeminiSDKClient;
  env?: Record<string, string | undefined>;
  baseBackoffMs?: number;
  randomFn?: () => number;
}

const BLOCKED_FINISH_REASONS = new Set<string>([
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.LANGUAGE,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
]);

function mapFinishReason(rawReason: FinishReason | string | undefined): AIFinishReason {
  if (!rawReason) {
    return "unknown";
  }
  if (rawReason === FinishReason.STOP) {
    return "stop";
  }
  if (rawReason === FinishReason.MAX_TOKENS) {
    return "max_tokens";
  }
  if (BLOCKED_FINISH_REASONS.has(rawReason)) {
    return "content_blocked";
  }
  if (
    rawReason === FinishReason.MALFORMED_RESPONSE ||
    rawReason === FinishReason.MALFORMED_FUNCTION_CALL
  ) {
    return "malformed_output";
  }
  return "other";
}

function extractUsageMetadata(
  response: GenerateContentResponse
): AIUsageMetadata | null {
  const usage = response.usageMetadata;
  if (!usage) {
    return null;
  }

  const inputTokens =
    typeof usage.promptTokenCount === "number" ? usage.promptTokenCount : null;
  const outputTokens =
    typeof usage.candidatesTokenCount === "number"
      ? usage.candidatesTokenCount
      : null;
  const totalTokens =
    typeof usage.totalTokenCount === "number" ? usage.totalTokenCount : null;

  if (inputTokens === null && outputTokens === null && totalTokens === null) {
    return null;
  }

  const normalized: AIUsageMetadata = {
    inputTokens,
    outputTokens,
    totalTokens,
  };

  if (typeof usage.thoughtsTokenCount === "number") {
    normalized.thoughtsTokens = usage.thoughtsTokenCount;
  }
  if (typeof usage.cachedContentTokenCount === "number") {
    normalized.cachedInputTokens = usage.cachedContentTokenCount;
  }

  return normalized;
}

function extractTextFromResponse(
  response: GenerateContentResponse,
  requestId: string
): { text: string; finishReason: AIFinishReason } {
  if (response.promptFeedback?.blockReason) {
    throw new AIProviderError({
      code: "CONTENT_BLOCKED",
      message: "AI request was blocked by safety or policy filters.",
      retryable: false,
      provider: "gemini",
      httpStatus: 422,
      requestId,
    });
  }

  const primaryCandidate = response.candidates?.[0];
  if (!primaryCandidate) {
    throw new AIProviderError({
      code: "INVALID_MODEL_OUTPUT",
      message: "Gemini returned no response candidates.",
      retryable: false,
      provider: "gemini",
      requestId,
    });
  }

  const mappedFinishReason = mapFinishReason(primaryCandidate.finishReason);

  if (mappedFinishReason === "content_blocked") {
    throw new AIProviderError({
      code: "CONTENT_BLOCKED",
      message: "Gemini blocked the generated output due to content policy.",
      retryable: false,
      provider: "gemini",
      httpStatus: 422,
      requestId,
    });
  }

  if (mappedFinishReason === "max_tokens") {
    throw new AIProviderError({
      code: "OUTPUT_TRUNCATED",
      message: "Gemini response was truncated at the maximum output token limit.",
      retryable: false,
      provider: "gemini",
      requestId,
    });
  }

  if (mappedFinishReason === "malformed_output") {
    throw new AIProviderError({
      code: "INVALID_MODEL_OUTPUT",
      message: "Gemini produced a malformed response.",
      retryable: false,
      provider: "gemini",
      requestId,
    });
  }

  const parts = primaryCandidate.content?.parts ?? [];
  const textParts: string[] = [];
  for (const part of parts) {
    if (typeof part.text === "string" && !part.thought) {
      textParts.push(part.text);
    }
  }

  const combinedText = textParts.join("").trim();
  if (combinedText.length === 0) {
    throw new AIProviderError({
      code: "INVALID_MODEL_OUTPUT",
      message: "Gemini returned an empty text response.",
      retryable: false,
      provider: "gemini",
      requestId,
    });
  }

  return {
    text: combinedText,
    finishReason: mappedFinishReason,
  };
}

function buildContents(
  input: string | undefined,
  messages: Array<{ role: "user" | "assistant"; content: string }> | undefined
): Content[] {
  const contents: Content[] = [];
  if (messages && messages.length > 0) {
    for (const msg of messages) {
      contents.push({
        role: msg.role === "assistant" ? "model" : "user",
        parts: [{ text: msg.content }],
      });
    }
  }
  if (input && input.length > 0) {
    contents.push({
      role: "user",
      parts: [{ text: input }],
    });
  }
  return contents;
}

export class GeminiProvider implements AIProvider {
  readonly id = "gemini" as const;
  private readonly options: GeminiProviderOptions;

  constructor(options: GeminiProviderOptions = {}) {
    this.options = options;
  }

  private resolveConfig(requestId: string): {
    apiKey: string;
    defaultModelId: string;
  } {
    if (this.options.apiKey && this.options.defaultModelId) {
      return {
        apiKey: this.options.apiKey,
        defaultModelId: this.options.defaultModelId,
      };
    }

    try {
      const parsed = parseGeminiConfig(this.options.env);
      return {
        apiKey: this.options.apiKey ?? parsed.apiKey,
        defaultModelId: this.options.defaultModelId ?? parsed.modelId,
      };
    } catch (error) {
      const message =
        error instanceof EnvironmentConfigurationError
          ? error.message
          : "Gemini provider configuration is invalid.";
      throw new AIProviderError({
        code: "CONFIGURATION_ERROR",
        message,
        retryable: false,
        provider: this.id,
        httpStatus: 503,
        requestId,
      });
    }
  }

  private createClient(apiKey: string): GeminiSDKClient {
    if (this.options.clientFactory) {
      return this.options.clientFactory(apiKey);
    }
    return new GoogleGenAI({ apiKey });
  }

  async generateText(request: AIRequest): Promise<AIResponse<string>> {
    const requestId = request.requestId ?? crypto.randomUUID();
    const { apiKey, defaultModelId } = this.resolveConfig(requestId);
    const validated = validateAIRequestInput(request, this.id, requestId);
    const modelId = validated.modelId ?? defaultModelId;
    const client = this.createClient(apiKey);
    const contents = buildContents(validated.input, validated.messages);

    const execResult = await executeWithTimeoutAndRetry(
      async ({ remainingMs, signal }) => {
        const config: GenerateContentConfig = {
          abortSignal: signal,
          automaticContinuation: false,
          httpOptions: {
            timeout: remainingMs,
            retryOptions: { attempts: 1 },
          },
        };
        if (validated.systemInstruction) {
          config.systemInstruction = validated.systemInstruction;
        }
        if (validated.temperature !== undefined) {
          config.temperature = validated.temperature;
        }
        if (validated.maxOutputTokens !== undefined) {
          config.maxOutputTokens = validated.maxOutputTokens;
        }

        const raw = await client.models.generateContent({
          model: modelId,
          contents,
          config,
        });

        const extracted = extractTextFromResponse(raw, requestId);
        return {
          text: extracted.text,
          finishReason: extracted.finishReason,
          usage: extractUsageMetadata(raw),
          resolvedModelId: raw.modelVersion ?? modelId,
        };
      },
      {
        provider: this.id,
        requestId,
        timeoutMs: validated.timeoutMs,
        maxRetries: validated.retryPolicy?.maxRetries ?? 1,
        retryOnInvalidOutput: false,
        callerSignal: request.abortSignal,
        baseBackoffMs: this.options.baseBackoffMs,
        randomFn: this.options.randomFn,
      }
    );

    return {
      provider: this.id,
      modelId: execResult.result.resolvedModelId,
      data: execResult.result.text,
      finishReason: execResult.result.finishReason,
      usage: execResult.result.usage,
      durationMs: execResult.durationMs,
      requestId,
      attemptCount: execResult.attemptCount,
    };
  }

  async generateStructured<TOutput>(
    request: StructuredAIRequest<TOutput>
  ): Promise<AIResponse<TOutput>> {
    const requestId = request.requestId ?? crypto.randomUUID();
    const { apiKey, defaultModelId } = this.resolveConfig(requestId);
    const validated = validateAIRequestInput(request, this.id, requestId);
    const modelId = validated.modelId ?? defaultModelId;
    const responseJsonSchema = zodSchemaToProviderJsonSchema(
      request.schema,
      this.id,
      requestId
    );
    const client = this.createClient(apiKey);
    const contents = buildContents(validated.input, validated.messages);

    const execResult = await executeWithTimeoutAndRetry(
      async ({ remainingMs, signal }) => {
        const config: GenerateContentConfig = {
          abortSignal: signal,
          automaticContinuation: false,
          responseMimeType: "application/json",
          responseJsonSchema,
          httpOptions: {
            timeout: remainingMs,
            retryOptions: { attempts: 1 },
          },
        };
        if (validated.systemInstruction) {
          config.systemInstruction = validated.systemInstruction;
        }
        if (validated.temperature !== undefined) {
          config.temperature = validated.temperature;
        }
        if (validated.maxOutputTokens !== undefined) {
          config.maxOutputTokens = validated.maxOutputTokens;
        }

        const raw = await client.models.generateContent({
          model: modelId,
          contents,
          config,
        });

        const extracted = extractTextFromResponse(raw, requestId);

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(extracted.text);
        } catch {
          throw new AIProviderError({
            code: "INVALID_MODEL_OUTPUT",
            message: "Gemini structured output was not valid JSON.",
            retryable: false,
            provider: this.id,
            requestId,
          });
        }

        const validatedOutput = request.schema.safeParse(parsedJson);
        if (!validatedOutput.success) {
          const issues = validatedOutput.error.issues
            .slice(0, 3)
            .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
            .join("; ");
          throw new AIProviderError({
            code: "INVALID_MODEL_OUTPUT",
            message: `Gemini structured output failed schema validation: ${issues}`,
            retryable: false,
            provider: this.id,
            requestId,
          });
        }

        return {
          data: validatedOutput.data,
          finishReason: extracted.finishReason,
          usage: extractUsageMetadata(raw),
          resolvedModelId: raw.modelVersion ?? modelId,
        };
      },
      {
        provider: this.id,
        requestId,
        timeoutMs: validated.timeoutMs,
        maxRetries: validated.retryPolicy?.maxRetries ?? 1,
        retryOnInvalidOutput:
          validated.retryPolicy?.retryOnInvalidOutput ?? false,
        callerSignal: request.abortSignal,
        baseBackoffMs: this.options.baseBackoffMs,
        randomFn: this.options.randomFn,
      }
    );

    return {
      provider: this.id,
      modelId: execResult.result.resolvedModelId,
      data: execResult.result.data,
      finishReason: execResult.result.finishReason,
      usage: execResult.result.usage,
      durationMs: execResult.durationMs,
      requestId,
      attemptCount: execResult.attemptCount,
    };
  }

  async listModels(): Promise<AIModelDescriptor[]> {
    const requestId = crypto.randomUUID();
    const { apiKey, defaultModelId } = this.resolveConfig(requestId);
    const client = this.createClient(apiKey);

    const execResult = await executeWithTimeoutAndRetry(
      async () => {
        const pager = await client.models.list();
        const descriptors: AIModelDescriptor[] = [];
        for await (const model of pager) {
          const rawName = model.name ?? "";
          const modelId = rawName.replace(/^models\//, "");
          if (!modelId) {
            continue;
          }
          const supportsGenerateContent =
            model.supportedActions?.includes("generateContent") ?? false;
          descriptors.push({
            provider: this.id,
            modelId,
            displayName: model.displayName,
            status:
              modelId === defaultModelId
                ? "configured"
                : "discovered_unverified",
            capabilities: {
              textGeneration: supportsGenerateContent,
              // Do not assume discovered models support our strict structured-output contract until verified.
              structuredOutput: false,
              systemInstruction: supportsGenerateContent,
              temperature: typeof model.temperature === "number",
            },
            inputTokenLimit: model.inputTokenLimit ?? null,
            outputTokenLimit: model.outputTokenLimit ?? null,
          });
        }
        return descriptors;
      },
      {
        provider: this.id,
        requestId,
        timeoutMs: 15_000,
        maxRetries: 0,
        retryOnInvalidOutput: false,
      }
    );

    return execResult.result;
  }
}
