import type { z } from "zod";

export type AIProviderId = "gemini" | (string & {});

export type AIMessageRole = "user" | "assistant";

export interface AIMessage {
  role: AIMessageRole;
  content: string;
}

export interface AIRetryPolicy {
  maxRetries?: number;
  retryOnInvalidOutput?: boolean;
}

export interface AIRequest {
  modelId?: string;
  systemInstruction?: string;
  input?: string;
  messages?: AIMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  requestId?: string;
  retryPolicy?: AIRetryPolicy;
}

export interface StructuredAIRequest<TOutput> extends AIRequest {
  schema: z.ZodType<TOutput>;
  schemaName?: string;
}

export type AIFinishReason =
  | "stop"
  | "max_tokens"
  | "content_blocked"
  | "malformed_output"
  | "other"
  | "unknown";

export interface AIUsageMetadata {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  thoughtsTokens?: number | null;
  cachedInputTokens?: number | null;
}

export interface AIResponse<TData> {
  provider: AIProviderId;
  modelId: string;
  data: TData;
  finishReason: AIFinishReason;
  usage: AIUsageMetadata | null;
  durationMs: number;
  requestId: string;
  attemptCount: number;
}

export type AIModelCapabilityStatus =
  | "configured"
  | "verified"
  | "discovered_unverified"
  | "unavailable";

export interface AIModelCapabilities {
  textGeneration: boolean;
  structuredOutput: boolean;
  systemInstruction: boolean;
  temperature: boolean;
}

export interface AIModelDescriptor {
  provider: AIProviderId;
  modelId: string;
  displayName?: string;
  status: AIModelCapabilityStatus;
  capabilities: AIModelCapabilities;
  inputTokenLimit?: number | null;
  outputTokenLimit?: number | null;
}

export interface AIProvider {
  readonly id: AIProviderId;
  generateText(request: AIRequest): Promise<AIResponse<string>>;
  generateStructured<TOutput>(
    request: StructuredAIRequest<TOutput>
  ): Promise<AIResponse<TOutput>>;
  listModels(): Promise<AIModelDescriptor[]>;
}
