import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createDefaultAIGateway } from "@/providers/gateway";
import { agentDecisionSchema } from "@/providers/schemas";

const researchTaskSchema = z
  .object({
    title: z.string().trim().min(1),
    proposedSteps: z.array(z.string().trim().min(1)).length(3),
    taskCategory: z.string().trim().min(1),
  })
  .strict();

describe("Live Gemini API integration", () => {
  it(
    "verifies configured model, generates text, and generates schema-validated structured JSON",
    async () => {
      const gateway = createDefaultAIGateway();
      const configured = gateway.getConfiguredModelInfo();
      expect(configured.provider).toBe("gemini");
      expect(configured.modelId.length).toBeGreaterThan(0);

      // 1. Verify configured model supports structured output
      const capability = await gateway.verifyConfiguredModel();
      expect(capability.status).toBe("verified");
      expect(capability.capabilities.structuredOutput).toBe(true);

      // 2. Small text generation request
      const textResult = await gateway.generateText({
        systemInstruction: "Respond in one concise sentence.",
        input: "State one benefit of structured JSON validation for AI agents.",
        temperature: 0.2,
        maxOutputTokens: 120,
        timeoutMs: 20_000,
      });
      expect(textResult.provider).toBe("gemini");
      expect(textResult.data.length).toBeGreaterThan(5);
      expect(textResult.finishReason).toBe("stop");

      // 3. Small structured output request
      const structuredResult = await gateway.generateStructured({
        systemInstruction:
          "Return a valid JSON object matching the schema exactly.",
        input:
          "Return a JSON object describing a research task with a title, three proposed steps and a task category.",
        schema: researchTaskSchema,
        schemaName: "research_task_plan",
        temperature: 0.2,
        maxOutputTokens: 300,
        timeoutMs: 20_000,
      });

      expect(structuredResult.provider).toBe("gemini");
      expect(structuredResult.finishReason).toBe("stop");
      expect(structuredResult.data.title.length).toBeGreaterThan(0);
      expect(structuredResult.data.proposedSteps).toHaveLength(3);
      expect(structuredResult.data.taskCategory.length).toBeGreaterThan(0);

      // 4. Verify future agent decision contract works against live model
      const decisionResult = await gateway.generateStructured({
        systemInstruction:
          "Propose the next action as a strict JSON object matching the decision schema.",
        input:
          "A student asks for merit scholarships in India. Propose a single call_tool decision to search using web_search.",
        schema: agentDecisionSchema,
        schemaName: "agent_decision",
        temperature: 0.1,
        maxOutputTokens: 250,
        timeoutMs: 20_000,
      });
      expect(["call_tool", "ask_user", "finish"]).toContain(
        decisionResult.data.type
      );

      console.info(
        JSON.stringify({
          configuredModel: configured.modelId,
          verifiedModel: capability.modelId,
          textResult: {
            modelId: textResult.modelId,
            finishReason: textResult.finishReason,
            durationMs: textResult.durationMs,
            usage: textResult.usage,
          },
          structuredResult: {
            modelId: structuredResult.modelId,
            finishReason: structuredResult.finishReason,
            durationMs: structuredResult.durationMs,
            usage: structuredResult.usage,
            title: structuredResult.data.title,
            stepsCount: structuredResult.data.proposedSteps.length,
            taskCategory: structuredResult.data.taskCategory,
          },
          decisionResult: {
            modelId: decisionResult.modelId,
            type: decisionResult.data.type,
            durationMs: decisionResult.durationMs,
            usage: decisionResult.usage,
          },
        })
      );
    },
    45_000
  );
});
