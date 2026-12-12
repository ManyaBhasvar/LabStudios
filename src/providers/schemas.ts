import { z } from "zod";
import { AIProviderError } from "@/providers/errors";
import type { AIProviderId } from "@/providers/types";

export const MAX_PROMPT_CHARS = 100_000;
export const MAX_SYSTEM_INSTRUCTION_CHARS = 25_000;
export const MAX_MESSAGES_COUNT = 50;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const MIN_REQUEST_TIMEOUT_MS = 100;
export const MAX_REQUEST_TIMEOUT_MS = 120_000;
export const MAX_OUTPUT_TOKENS_LIMIT = 65_536;

export const modelIdSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9._:/-]{1,127}$/i,
    "Model identifier must contain valid model name characters."
  );

export const aiMessageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(MAX_PROMPT_CHARS),
  })
  .strict();

export const aiRetryPolicySchema = z
  .object({
    maxRetries: z.number().int().min(0).max(1).default(1),
    retryOnInvalidOutput: z.boolean().default(false),
  })
  .strict();

export const aiRequestSchema = z
  .object({
    modelId: modelIdSchema.optional(),
    systemInstruction: z
      .string()
      .trim()
      .min(1)
      .max(MAX_SYSTEM_INSTRUCTION_CHARS)
      .optional(),
    input: z.string().trim().min(1).max(MAX_PROMPT_CHARS).optional(),
    messages: z
      .array(aiMessageSchema)
      .min(1)
      .max(MAX_MESSAGES_COUNT)
      .optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z
      .number()
      .int()
      .min(1)
      .max(MAX_OUTPUT_TOKENS_LIMIT)
      .optional(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_REQUEST_TIMEOUT_MS)
      .max(MAX_REQUEST_TIMEOUT_MS)
      .default(DEFAULT_REQUEST_TIMEOUT_MS),
    requestId: z.string().trim().min(1).max(128).optional(),
    retryPolicy: aiRetryPolicySchema.optional(),
  })
  .superRefine((value, ctx) => {
    const hasInput = typeof value.input === "string" && value.input.length > 0;
    const hasMessages =
      Array.isArray(value.messages) && value.messages.length > 0;
    if (!hasInput && !hasMessages) {
      ctx.addIssue({
        code: "custom",
        path: ["input"],
        message: "Either input or messages must be provided.",
      });
    }
  });

export type ValidatedAIRequest = z.infer<typeof aiRequestSchema>;

export function validateAIRequestInput(
  rawRequest: unknown,
  provider: AIProviderId,
  requestId: string
): ValidatedAIRequest {
  const parsed = aiRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
      .join("; ");
    throw new AIProviderError({
      code: "INVALID_REQUEST",
      message: `Invalid AI request configuration: ${details}`,
      retryable: false,
      provider,
      httpStatus: 400,
      requestId,
    });
  }
  return parsed.data;
}

const SUPPORTED_GEMINI_JSON_SCHEMA_KEYS = new Set([
  "$id",
  "$defs",
  "$ref",
  "$anchor",
  "type",
  "format",
  "title",
  "description",
  "enum",
  "items",
  "prefixItems",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "anyOf",
  "oneOf",
  "properties",
  "additionalProperties",
  "required",
]);

function normalizeJsonSchemaNode(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => normalizeJsonSchemaNode(item));
  }
  if (typeof node !== "object" || node === null) {
    return node;
  }

  const record = node as Record<string, unknown>;
  const output: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (key === "$schema" || key === "propertyNames") {
      continue;
    }

    if (key === "const") {
      output.enum = [value];
      continue;
    }

    if (!SUPPORTED_GEMINI_JSON_SCHEMA_KEYS.has(key)) {
      continue;
    }

    // Omit large array bounds (> 5) from Gemini's FSM responseJsonSchema to prevent
    // "too many states for serving" 400 errors; Zod still enforces exact bounds locally.
    if (key === "maxItems" && typeof value === "number" && value > 5) {
      continue;
    }
    if (key === "minItems" && typeof value === "number" && value > 5) {
      continue;
    }

    if (key === "properties" && typeof value === "object" && value !== null) {
      const normalizedProps: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(
        value as Record<string, unknown>
      )) {
        normalizedProps[propKey] = normalizeJsonSchemaNode(propSchema);
      }
      output.properties = normalizedProps;
      continue;
    }

    if (key === "$defs" && typeof value === "object" && value !== null) {
      const normalizedDefs: Record<string, unknown> = {};
      for (const [defKey, defSchema] of Object.entries(
        value as Record<string, unknown>
      )) {
        normalizedDefs[defKey] = normalizeJsonSchemaNode(defSchema);
      }
      output.$defs = normalizedDefs;
      continue;
    }

    if (key === "additionalProperties") {
      if (
        typeof value === "object" &&
        value !== null &&
        Object.keys(value as Record<string, unknown>).length === 0
      ) {
        output.additionalProperties = true;
      } else if (typeof value === "boolean") {
        output.additionalProperties = value;
      } else {
        output.additionalProperties = normalizeJsonSchemaNode(value);
      }
      continue;
    }

    output[key] = normalizeJsonSchemaNode(value);
  }

  return output;
}

export function zodSchemaToProviderJsonSchema(
  schema: z.ZodType,
  provider: AIProviderId = "gemini",
  requestId: string = "schema-conversion",
  options?: { io?: "input" | "output" }
): Record<string, unknown> {
  let rawJsonSchema: unknown;
  try {
    rawJsonSchema = z.toJSONSchema(schema, {
      unrepresentable: "throw",
      ...(options?.io ? { io: options.io } : {}),
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Schema cannot be represented as JSON Schema.";
    throw new AIProviderError({
      code: "CONFIGURATION_ERROR",
      message: `Unsupported structured output schema: ${message}`,
      retryable: false,
      provider,
      httpStatus: 400,
      requestId,
    });
  }

  const normalized = normalizeJsonSchemaNode(rawJsonSchema);
  if (typeof normalized !== "object" || normalized === null || Array.isArray(normalized)) {
    throw new AIProviderError({
      code: "CONFIGURATION_ERROR",
      message: "Structured output schema did not produce a valid JSON Schema object.",
      retryable: false,
      provider,
      httpStatus: 400,
      requestId,
    });
  }

  return normalized as Record<string, unknown>;
}

// Future Dynamic Harness Agent Decision Contract (proposal-only in Checkpoint 03)
export const callToolDecisionSchema = z
  .object({
    type: z.literal("call_tool"),
    toolName: z.string().trim().min(1).max(100),
    arguments: z.record(z.string(), z.unknown()),
    summary: z.string().trim().min(1).max(500),
  })
  .strict();

export const askUserDecisionSchema = z
  .object({
    type: z.literal("ask_user"),
    question: z.string().trim().min(1).max(500),
  })
  .strict();

export const finishDecisionSchema = z
  .object({
    type: z.literal("finish"),
    summary: z.string().trim().min(1).max(500),
  })
  .strict();

export const agentDecisionSchema = z.discriminatedUnion("type", [
  callToolDecisionSchema,
  askUserDecisionSchema,
  finishDecisionSchema,
]);

export type CallToolDecision = z.infer<typeof callToolDecisionSchema>;
export type AskUserDecision = z.infer<typeof askUserDecisionSchema>;
export type FinishDecision = z.infer<typeof finishDecisionSchema>;
export type AgentDecision = z.infer<typeof agentDecisionSchema>;
