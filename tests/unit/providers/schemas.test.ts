import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AIProviderError } from "@/providers/errors";
import {
  agentDecisionSchema,
  validateAIRequestInput,
  zodSchemaToProviderJsonSchema,
} from "@/providers/schemas";
import {
  generateSpreadsheetInputSchema,
  genericSpreadsheetInputSchema,
  sanitizeToolParametersForAgent,
} from "@/tools/schemas";

describe("provider schemas and decision contract", () => {
  it("validates valid AI request inputs and rejects missing prompt/messages", () => {
    const valid = validateAIRequestInput(
      {
        modelId: "gemini-3.8-flash",
        systemInstruction: "Be concise.",
        input: "Summarize scholarships.",
        temperature: 0.2,
        maxOutputTokens: 512,
        timeoutMs: 5000,
      },
      "gemini",
      "req-1"
    );
    expect(valid.modelId).toBe("gemini-3.8-flash");

    expect(() =>
      validateAIRequestInput({}, "gemini", "req-2")
    ).toThrow(AIProviderError);

    expect(() =>
      validateAIRequestInput(
        { modelId: "invalid model id with spaces", input: "hi" },
        "gemini",
        "req-3"
      )
    ).toThrow(AIProviderError);
  });

  it("converts supported Zod schemas to Gemini-compatible JSON Schema without $schema or const", () => {
    const schema = z
      .object({
        title: z.string(),
        steps: z.array(z.string()).min(3).max(3),
        category: z.enum(["research", "analysis"]),
        mode: z.literal("structured"),
      })
      .strict();

    const jsonSchema = zodSchemaToProviderJsonSchema(schema);
    expect(jsonSchema.$schema).toBeUndefined();
    expect(jsonSchema.type).toBe("object");
    const props = jsonSchema.properties as Record<string, Record<string, unknown>>;
    expect(props.mode.const).toBeUndefined();
    expect(props.mode.enum).toEqual(["structured"]);
  });

  it("throws CONFIGURATION_ERROR when a schema cannot be represented as JSON Schema", () => {
    const unsupported = z.object({ createdAt: z.date() });
    expect(() => zodSchemaToProviderJsonSchema(unsupported)).toThrow(
      AIProviderError
    );
  });

  it("strips FSM-heavy bounds from nested spreadsheet JSON schemas and omits scholarshipRecords for custom agents", () => {
    const fullSchema = zodSchemaToProviderJsonSchema(generateSpreadsheetInputSchema);
    const fullSerialized = JSON.stringify(fullSchema);
    expect(fullSerialized).not.toContain('"minItems"');
    expect(fullSerialized).not.toContain('"maxItems"');
    expect(fullSerialized).not.toContain('"minimum"');
    expect(fullSerialized).not.toContain('"maximum"');

    const genericSchema = zodSchemaToProviderJsonSchema(genericSpreadsheetInputSchema);
    const genericProps = genericSchema.properties as Record<string, unknown>;
    expect(genericProps.scholarshipRecords).toBeUndefined();

    const customParams = sanitizeToolParametersForAgent(
      "generate_spreadsheet",
      fullSchema,
      null
    );
    expect(
      (customParams.properties as Record<string, unknown>).scholarshipRecords
    ).toBeUndefined();

    const scholarshipParams = sanitizeToolParametersForAgent(
      "generate_spreadsheet",
      fullSchema,
      "scholarship-discovery"
    );
    expect(
      (scholarshipParams.properties as Record<string, unknown>).scholarshipRecords
    ).toBeDefined();
  });

  it("validates call_tool, ask_user, and finish agent decision contracts strictly", () => {
    expect(
      agentDecisionSchema.parse({
        type: "call_tool",
        toolName: "web_search",
        arguments: { query: "Merit scholarships for Class 11 students" },
        summary: "Search for relevant scholarship opportunities",
      })
    ).toMatchObject({ type: "call_tool", toolName: "web_search" });

    expect(
      agentDecisionSchema.parse({
        type: "ask_user",
        question: "What is your education level?",
      })
    ).toMatchObject({ type: "ask_user" });

    expect(
      agentDecisionSchema.parse({
        type: "finish",
        summary: "The requested research has been completed",
      })
    ).toMatchObject({ type: "finish" });

    expect(() =>
      agentDecisionSchema.parse({
        type: "call_tool",
        toolName: "web_search",
        arguments: {},
        summary: "ok",
        extraField: "disallowed",
      })
    ).toThrow();

    expect(() =>
      agentDecisionSchema.parse({
        type: "unknown_action",
        summary: "bad",
      })
    ).toThrow();
  });
});
