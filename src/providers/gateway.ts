import "server-only";
import { GeminiProvider, type GeminiProviderOptions } from "@/providers/gemini";
import {
  ModelRegistry,
  type ConfiguredModelSummary,
} from "@/providers/model-registry";
import { ProviderRegistry } from "@/providers/registry";
import type {
  AIModelDescriptor,
  AIProviderId,
  AIRequest,
  AIResponse,
  StructuredAIRequest,
} from "@/providers/types";

export interface AIGatewayOptions {
  defaultProviderId?: AIProviderId;
  providerRegistry: ProviderRegistry;
  modelRegistry: ModelRegistry;
}

export class AIGateway {
  private readonly defaultProviderId: AIProviderId;
  private readonly providerRegistry: ProviderRegistry;
  private readonly modelRegistry: ModelRegistry;

  constructor(options: AIGatewayOptions) {
    this.defaultProviderId = options.defaultProviderId ?? "gemini";
    this.providerRegistry = options.providerRegistry;
    this.modelRegistry = options.modelRegistry;
  }

  getConfiguredModelInfo(
    providerId: AIProviderId = this.defaultProviderId
  ): ConfiguredModelSummary {
    return this.modelRegistry.getConfiguredDefault(providerId);
  }

  async generateText(
    request: AIRequest,
    providerId: AIProviderId = this.defaultProviderId
  ): Promise<AIResponse<string>> {
    const requestId = request.requestId ?? crypto.randomUUID();
    const provider = this.providerRegistry.get(providerId, requestId);
    if (request.modelId !== undefined) {
      this.modelRegistry.validateModelId(request.modelId, providerId, requestId);
    }
    return provider.generateText({
      ...request,
      requestId,
    });
  }

  async generateStructured<TOutput>(
    request: StructuredAIRequest<TOutput>,
    providerId: AIProviderId = this.defaultProviderId
  ): Promise<AIResponse<TOutput>> {
    const requestId = request.requestId ?? crypto.randomUUID();
    const provider = this.providerRegistry.get(providerId, requestId);
    if (request.modelId !== undefined) {
      this.modelRegistry.validateModelId(request.modelId, providerId, requestId);
    }
    return provider.generateStructured({
      ...request,
      requestId,
    });
  }

  async listModels(
    providerId: AIProviderId = this.defaultProviderId
  ): Promise<AIModelDescriptor[]> {
    const provider = this.providerRegistry.get(providerId);
    return this.modelRegistry.listModels(provider);
  }

  async verifyConfiguredModel(
    modelId?: string,
    providerId: AIProviderId = this.defaultProviderId
  ): Promise<AIModelDescriptor> {
    const provider = this.providerRegistry.get(providerId);
    return this.modelRegistry.verifyStructuredCapability(provider, modelId);
  }
}

export function createDefaultAIGateway(options?: {
  geminiOptions?: GeminiProviderOptions;
  env?: Record<string, string | undefined>;
}): AIGateway {
  const providerRegistry = new ProviderRegistry().register(
    new GeminiProvider({
      ...options?.geminiOptions,
      env: options?.env ?? options?.geminiOptions?.env,
    })
  );
  const modelRegistry = new ModelRegistry(
    options?.env ?? options?.geminiOptions?.env
  );

  return new AIGateway({
    defaultProviderId: "gemini",
    providerRegistry,
    modelRegistry,
  });
}
