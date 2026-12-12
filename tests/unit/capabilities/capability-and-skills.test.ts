import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { CapabilityEngine } from "@/core/capabilities/capability-engine";
import { handleCallToolDecision } from "@/core/harness/decision-handler";
import { selectActiveSkills } from "@/core/skills/selector";
import { getTrustedSkillRegistry } from "@/core/skills/loader";
import type { AgentDefinition, RunTaskState, UsageCounters } from "@/core/harness/types";
import { createDefaultToolGateway, createDefaultToolRegistry } from "@/tools/index";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";

function baseDefinition(overrides: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    ownerId: OWNER_ID,
    name: "Capability Test Agent",
    description: "Tests dynamic tool selection and trusted skills.",
    instructions: "Follow stage boundaries strictly.",
    knowledgeContext: { preference: "free" },
    modelConfig: { provider: "gemini" },
    enabledTools: [
      "read_knowledge",
      "web_search",
      "read_webpage",
      "generate_spreadsheet",
      "delete_artifact",
    ],
    enabledSkills: [],
    outputFormat: { type: "spreadsheet" },
    successCriteria: [],
    permissions: { allowDestructiveActions: false },
    resourceConfig: {
      maxSteps: 25,
      maxSearches: 12,
      maxWebpageReads: 10,
      maxToolExecutionMs: 180_000,
      maxModelCalls: 30,
    },
    definitionVersion: 1,
    ...overrides,
  };
}

const ZERO_USAGE: UsageCounters = {
  stepsExecuted: 0,
  logicalToolCalls: 0,
  toolAttempts: 0,
  searchesUsed: 0,
  webpageReadsUsed: 0,
  modelCalls: 0,
  modelAttempts: 0,
  cumulativeToolDurationMs: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
};

describe("Dynamic Capability Engine and Trusted Skills", () => {
  it("exposes stage-appropriate tools, blocks destructive/unauthorized expansions, and enforces activeTools in ToolGateway", async () => {
    const registry = createDefaultToolRegistry();
    const gateway = createDefaultToolGateway();
    const capabilityEngine = new CapabilityEngine();
    const definition = baseDefinition();
    const emptyState: RunTaskState = {
      analysis: null,
      plan: null,
      observations: [],
      userInputs: [],
      pendingQuestion: null,
      pendingApproval: null,
      generatedArtifactIds: [],
      lastCompletionRejectionReason: null,
    };

    const discoverTools = capabilityEngine.selectActiveTools({
      definition,
      registry,
      executionStage: "discover",
      taskState: emptyState,
    });
    expect(discoverTools).toEqual(["read_knowledge", "web_search"]);
    expect(discoverTools).not.toContain("delete_artifact");

    // Authorized non-destructive expansion works
    const expanded = capabilityEngine.evaluateToolExpansion({
      requestedToolId: "read_webpage",
      currentActiveTools: discoverTools,
      definition,
      registry,
    });
    expect(expanded.allowed).toBe(true);
    expect(expanded.expandedTools).toContain("read_webpage");

    // Unauthorized or destructive expansion is rejected
    const blockedReport = capabilityEngine.evaluateToolExpansion({
      requestedToolId: "generate_report", // Not in definition.enabledTools
      currentActiveTools: discoverTools,
      definition,
      registry,
    });
    expect(blockedReport.allowed).toBe(false);

    const blockedDestructive = capabilityEngine.evaluateToolExpansion({
      requestedToolId: "delete_artifact",
      currentActiveTools: discoverTools,
      definition,
      registry,
    });
    expect(blockedDestructive.allowed).toBe(false);

    // ToolGateway physically enforces activeTools restriction (generate_spreadsheet is in definition.enabledTools, but NOT activeTools here!)
    const outcome = await handleCallToolDecision({
      decision: {
        type: "call_tool",
        toolName: "generate_spreadsheet",
        arguments: {
          filename: "test.xlsx",
          sheets: [{ name: "S1", columns: ["A"], rows: [["1"]] }],
        },
        summary: "Try bypassing stage toolset",
      },
      ownerId: OWNER_ID,
      runId: crypto.randomUUID(),
      stepSequence: 1,
      definition,
      activeTools: ["read_knowledge", "web_search"],
      currentStage: "executing",
      limits: definition.resourceConfig,
      usage: ZERO_USAGE,
      toolGateway: gateway,
    });

    expect(outcome.toolResult?.status).toBe("permission_denied");
    expect(outcome.toolResult?.error?.code).toBe("TOOL_NOT_ALLOWED");
  });

  it("loads trusted skills, selects relevant skills dynamically, and rejects disabled or unknown skills", () => {
    const skillRegistry = getTrustedSkillRegistry();
    expect(skillRegistry.listAll().map((s) => s.id)).toEqual([
      "web_research",
      "eligibility_matching",
      "spreadsheet_generation",
    ]);
    expect(() => skillRegistry.listValidatedIds(["arbitrary_code_skill"])).toThrow(
      /unknown skill/i
    );

    const scholarshipDef = baseDefinition({
      name: "Scholarship Eligibility Agent",
      enabledSkills: ["web_research", "eligibility_matching"],
    });

    // Discover stage activates web_research + eligibility_matching, but NOT spreadsheet_generation (disabled)
    const discoverSkills = selectActiveSkills({
      definition: scholarshipDef,
      userRequest: "Find scholarship eligibility requirements and create comparison spreadsheet",
      executionStage: "discover",
      activeTools: ["web_search", "read_knowledge"],
    });
    expect(discoverSkills).toContain("web_research");
    expect(discoverSkills).toContain("eligibility_matching");
    expect(discoverSkills).not.toContain("spreadsheet_generation");

    // Disabled web_research must NOT activate even in discover stage
    const restrictedDef = baseDefinition({
      enabledSkills: ["spreadsheet_generation"],
    });
    const synthesizeSkills = selectActiveSkills({
      definition: restrictedDef,
      userRequest: "Search and compare scholarships into Excel",
      executionStage: "discover",
      activeTools: ["web_search", "generate_spreadsheet"],
    });
    expect(synthesizeSkills).toEqual(["spreadsheet_generation"]);
    expect(synthesizeSkills).not.toContain("web_research");
  });
});
