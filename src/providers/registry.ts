import "server-only";
import { AIProviderError } from "@/providers/errors";
import type { AIProvider, AIProviderId } from "@/providers/types";

export class ProviderRegistry {
  private readonly providers = new Map<AIProviderId, AIProvider>();

  register(provider: AIProvider): this {
    this.providers.set(provider.id, provider);
    return this;
  }

  get(
    providerId: AIProviderId,
    requestId: string = "provider-registry"
  ): AIProvider {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new AIProviderError({
        code: "CONFIGURATION_ERROR",
        message: `AI provider "${providerId}" is not registered.`,
        retryable: false,
        provider: providerId,
        httpStatus: 400,
        requestId,
      });
    }
    return provider;
  }

  has(providerId: AIProviderId): boolean {
    return this.providers.has(providerId);
  }

  listIds(): AIProviderId[] {
    return Array.from(this.providers.keys());
  }
}
