import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { AdaptationController } from "@/core/harness/adaptation-controller";
import { ADAPTATION_TRIGGERS } from "@/core/harness/adaptation-triggers";
import { compileDynamicHarness } from "@/core/harness/compiler";
import {
  assertProtectedInvariants,
  finalizeConfigTransition,
  hashObjective,
} from "@/core/harness/configuration";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import { createDefaultToolRegistry } from "@/tools/index";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const AGENT_ID = "22222222-2222-4222-8222-222222222222";

function makeDefinition(overrides: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    id: AGENT_ID,
    ownerId: OWNER_ID,
    name: "Research Assistant",
    description: "Finds reliable resources and compares options.",
    instructions: "Read knowledge context first, research live sources, verify, then export.",
    knowledgeContext: { budget: "free", level: "beginner" },
    modelConfig: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
    enabledTools: [
      "read_knowledge",
      "web_search",
      "read_webpage",
      "generate_spreadsheet",
    ],
    enabledSkills: [],
    outputFormat: { type: "spreadsheet" },
    successCriteria: ["Generate verified XLSX comparison."],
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

function emptyTaskState(): RunTaskState {
  return {
    analysis: null,
    plan: null,
    observations: [],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: [],
    lastCompletionRejectionReason: null,
  };
}

describe("Dynamic Harness Compiler and Adaptation Controller", () => {
  it("compiles distinct task-specific configurations and rejects unregistered tools", () => {
    const registry = createDefaultToolRegistry();
    const researchDef = makeDefinition();
    const reportOnlyDef = makeDefinition({
      name: "Markdown Writer",
      knowledgeContext: {},
      enabledTools: ["generate_report"],
      outputFormat: { type: "markdown" },
    });

    const researchConfig = compileDynamicHarness({
      definition: researchDef,
      userRequest: "Compare beginner JavaScript courses into an Excel shortlist",
      taskState: emptyTaskState(),
      registry,
      limits: researchDef.resourceConfig,
    });

    const reportConfig = compileDynamicHarness({
      definition: reportOnlyDef,
      userRequest: "Write a brief summary report",
      taskState: emptyTaskState(),
      registry,
      limits: reportOnlyDef.resourceConfig,
    });

    expect(researchConfig.version).toBe(1);
    expect(researchConfig.strategy).toBe("research_and_compare");
    expect(researchConfig.executionStage).toBe("discover");
    expect(researchConfig.activeTools).toEqual(["read_knowledge", "web_search"]);
    expect(researchConfig.activeSkills).toContain("web_research");

    expect(reportConfig.strategy).toBe("direct_deliverable");
    expect(reportConfig.executionStage).toBe("synthesize");
    expect(reportConfig.activeTools).toEqual(["generate_report"]);

    const invalidDef = makeDefinition({
      enabledTools: ["read_knowledge", "unknown_hacker_tool"],
    });
    expect(() =>
      compileDynamicHarness({
        definition: invalidDef,
        userRequest: "Run invalid tool",
        taskState: emptyTaskState(),
        registry,
        limits: invalidDef.resourceConfig,
      })
    ).toThrow(/unregistered tool/i);
  });

  it("increments configuration version only on meaningful changes and protects invariants", () => {
    const registry = createDefaultToolRegistry();
    const definition = makeDefinition({
      enabledSkills: ["web_research"],
    });
    const userRequest = "Compare courses";
    const initial = compileDynamicHarness({
      definition,
      userRequest,
      taskState: emptyTaskState(),
      registry,
      limits: definition.resourceConfig,
    });

    // No-op transition must keep version 1
    const noChange = finalizeConfigTransition({
      previous: initial,
      candidateWithoutVersionBump: {
        executionMode: "automatic",
        strategy: initial.strategy,
        executionStage: initial.executionStage,
        activeTools: initial.activeTools,
        activeSkills: initial.activeSkills,
        contextPolicy: initial.contextPolicy,
        verificationRequirements: initial.verificationRequirements,
        adaptationPolicy: initial.adaptationPolicy,
        protectedInvariants: initial.protectedInvariants,
      },
      definition,
      userRequest,
    });
    expect(noChange.diff.changed).toBe(false);
    expect(noChange.nextConfig.version).toBe(1);

    // Unauthorized tool or disabled skill mutation must throw invariant error
    expect(() =>
      assertProtectedInvariants({
        candidate: {
          ...initial,
          activeTools: ["generate_report"], // Not in definition.enabledTools!
        },
        definition,
        userRequest,
      })
    ).toThrow(/unauthorized tool/i);

    expect(() =>
      assertProtectedInvariants({
        candidate: {
          ...initial,
          activeSkills: ["spreadsheet_generation"], // Disabled!
        },
        definition,
        userRequest,
      })
    ).toThrow(/disabled skill/i);

    expect(() =>
      assertProtectedInvariants({
        candidate: {
          ...initial,
          protectedInvariants: {
            ...initial.protectedInvariants,
            originalObjectiveHash: hashObjective("Tampered objective"),
          },
        },
        definition,
        userRequest,
      })
    ).toThrow(/objective hash mismatch/i);
  });

  it("transitions runtime capabilities V1 -> V2 -> V3 deterministically as evidence arrives", () => {
    const registry = createDefaultToolRegistry();
    const controller = new AdaptationController();
    const definition = makeDefinition();
    const userRequest = "Compare free courses in an Excel table";

    const v1 = compileDynamicHarness({
      definition,
      userRequest,
      taskState: emptyTaskState(),
      registry,
      limits: definition.resourceConfig,
    });
    expect(v1.activeTools).toEqual(["read_knowledge", "web_search"]);

    // After web_search completes -> should trigger NEW_RELEVANT_EVIDENCE and advance to extract V2
    const afterSearchState: RunTaskState = {
      ...emptyTaskState(),
      observations: [
        {
          stepSequence: 1,
          actionName: "web_search",
          status: "completed",
          summary: "Found 3 course links.",
        },
      ],
    };

    const stepV2 = controller.adaptBeforeDecision({
      definition,
      userRequest,
      currentConfig: v1,
      taskState: afterSearchState,
      evidenceRecords: [
        {
          id: crypto.randomUUID(),
          run_id: crypto.randomUUID(),
          step_id: null,
          source_url: "https://example.org/course",
          excerpt: "Free JS course",
          source_reference: {},
          verification_method: "search_extract",
          verification_status: "unverified",
          retrieved_at: new Date().toISOString(),
          metadata: { isDiscoveryOnly: true },
        },
      ],
      registry,
      limits: definition.resourceConfig,
      usage: {
        stepsExecuted: 1,
        logicalToolCalls: 1,
        toolAttempts: 1,
        searchesUsed: 1,
        webpageReadsUsed: 0,
        modelCalls: 2,
        modelAttempts: 2,
        cumulativeToolDurationMs: 400,
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
      },
    });

    expect(stepV2.triggersDetected).toContain(
      ADAPTATION_TRIGGERS.NEW_RELEVANT_EVIDENCE
    );
    expect(stepV2.config.version).toBe(2);
    expect(stepV2.config.executionStage).toBe("extract");
    expect(stepV2.config.activeTools).toContain("read_webpage");
    expect(
      stepV2.events.some((e) => e.event_type === "harness_reconfigured")
    ).toBe(true);
    expect(stepV2.events.some((e) => e.event_type === "toolset_changed")).toBe(
      true
    );

    // After read_webpage succeeds -> advances to synthesize V3 exposing generate_spreadsheet
    const afterExtractState: RunTaskState = {
      ...afterSearchState,
      observations: [
        ...afterSearchState.observations,
        {
          stepSequence: 2,
          actionName: "read_webpage",
          status: "completed",
          summary: "Extracted full syllabus.",
          untrustedDataExcerpt: "JavaScript fundamentals syllabus...",
        },
      ],
    };

    const stepV3 = controller.adaptBeforeDecision({
      definition,
      userRequest,
      currentConfig: stepV2.config,
      taskState: afterExtractState,
      evidenceRecords: [],
      registry,
      limits: definition.resourceConfig,
      usage: {
        stepsExecuted: 2,
        logicalToolCalls: 2,
        toolAttempts: 2,
        searchesUsed: 1,
        webpageReadsUsed: 1,
        modelCalls: 3,
        modelAttempts: 3,
        cumulativeToolDurationMs: 800,
        inputTokens: 200,
        outputTokens: 90,
        totalTokens: 290,
      },
    });

    expect(stepV3.config.version).toBe(3);
    expect(stepV3.config.executionStage).toBe("synthesize");
    expect(stepV3.config.activeTools).toContain("generate_spreadsheet");
    expect(stepV3.config.activeSkills).toContain("spreadsheet_generation");
  });
});
