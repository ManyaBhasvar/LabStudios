import "server-only";
import { z } from "zod";
import { parseGeminiConfig } from "@/lib/env/ai";
import { EnvironmentConfigurationError } from "@/lib/env/server";
import { AIProviderError } from "@/providers/errors";
import { modelIdSchema } from "@/providers/schemas";
import type {
  AIModelDescriptor,
  AIProvider,
  AIProviderId,
} from "@/providers/types";

export interface ConfiguredModelSummary {
  provider: AIProviderId;
  modelId: string;
  status: "configured" | "verified";
}

const capabilityProbeSchema = z
  .object({
    status: z.literal("ok"),
  })
  .strict();

export class ModelRegistry {
  private readonly verifiedModels = new Map<string, AIModelDescriptor>();
  private readonly env: Record<string, string | undefined>;

  constructor(env: Record<string, string | undefined> = process.env) {
    this.env = env;
  }

  getConfiguredDefault(
    providerId: AIProviderId = "gemini",
    requestId: string = "model-registry"
  ): ConfiguredModelSummary {
    if (providerId !== "gemini") {
      throw new AIProviderError({
        code: "CONFIGURATION_ERROR",
        message: `Provider "${providerId}" is not configured.`,
        retryable: false,
        provider: providerId,
        httpStatus: 400,
        requestId,
      });
    }

    try {
      const config = parseGeminiConfig(this.env);
      const cacheKey = `${providerId}:${config.modelId}`;
      return {
        provider: providerId,
        modelId: config.modelId,
        status: this.verifiedModels.has(cacheKey) ? "verified" : "configured",
      };
    } catch (error) {
      const message =
        error instanceof EnvironmentConfigurationError
          ? error.message
          : "AI model configuration is invalid.";
      throw new AIProviderError({
        code: "CONFIGURATION_ERROR",
        message,
        retryable: false,
        provider: providerId,
        httpStatus: 503,
        requestId,
      });
    }
  }

  validateModelId(
    modelId: string,
    providerId: AIProviderId = "gemini",
    requestId: string = "model-validation"
  ): string {
    const parsed = modelIdSchema.safeParse(modelId);
    if (!parsed.success) {
      throw new AIProviderError({
        code: "INVALID_REQUEST",
        message: `Invalid model identifier "${modelId}".`,
        retryable: false,
        provider: providerId,
        httpStatus: 400,
        requestId,
      });
    }
    return parsed.data;
  }

  markModelVerified(descriptor: AIModelDescriptor): void {
    const key = `${descriptor.provider}:${descriptor.modelId}`;
    this.verifiedModels.set(key, {
      ...descriptor,
      status: "verified",
    });
  }

  async verifyStructuredCapability(
    provider: AIProvider,
    modelId?: string
  ): Promise<AIModelDescriptor> {
    const targetModelId =
      modelId !== undefined
        ? this.validateModelId(modelId, provider.id)
        : this.getConfiguredDefault(provider.id).modelId;

    const response = await provider.generateStructured({
      modelId: targetModelId,
      systemInstruction:
        "Respond strictly with the requested JSON verification object.",
      input: 'Return {"status":"ok"}.',
      schema: capabilityProbeSchema,
      schemaName: "model_capability_probe",
      temperature: 0,
      maxOutputTokens: 64,
      timeoutMs: 20_000,
      retryPolicy: { maxRetries: 1, retryOnInvalidOutput: false },
    });

    const verifiedDescriptor: AIModelDescriptor = {
      provider: provider.id,
      modelId: response.modelId || targetModelId,
      status: "verified",
      capabilities: {
        textGeneration: true,
        structuredOutput: true,
        systemInstruction: true,
        temperature: true,
      },
    };
    this.markModelVerified(verifiedDescriptor);
    // Also mark requested alias if modelVersion returned a dated/canonical suffix.
    if (verifiedDescriptor.modelId !== targetModelId) {
      this.markModelVerified({
        ...verifiedDescriptor,
        modelId: targetModelId,
      });
    }
    return verifiedDescriptor;
  }

  async listModels(provider: AIProvider): Promise<AIModelDescriptor[]> {
    const discovered = await provider.listModels();
    return discovered.map((item) => {
      const cached = this.verifiedModels.get(`${item.provider}:${item.modelId}`);
      return cached ?? item;
    });
  }
}
