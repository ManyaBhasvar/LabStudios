import { describe, expect, it } from "vitest";
import { evaluateBasicCompletion } from "@/core/harness/completion";
import { buildExecutionContextPrompt } from "@/core/harness/execution-context";
import {
  HARD_BUDGET_LIMITS,
  agentDefinitionSchema,
  agentPlanSchema,
} from "@/core/harness/schemas";
import {
  assertValidRunTransition,
  isTerminalRunStatus,
  isValidRunTransition,
} from "@/core/harness/state-machine";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import {
  checkBudgetForNextStep,
  checkBudgetForTool,
  clampBudgetLimits,
  createInitialUsageCounters,
} from "@/core/resources/basic-budget";
import type { ArtifactRecord } from "@/types/artifact";
import type { RunStepRecord } from "@/types/run";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const AGENT_A = "55555555-5555-4555-8555-555555555555";
const RUN_A = "33333333-3333-4333-8333-333333333333";

function makeDefinition(
  overrides: Partial<AgentDefinition> = {}
): AgentDefinition {
  return {
    id: AGENT_A,
    ownerId: OWNER_A,
    name: "Generic Research Agent",
    description: "Helps research topics",
    instructions: "Research and verify sources.",
    knowledgeContext: { audience: "beginner" },
    modelConfig: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
    enabledTools: ["web_search", "read_webpage", "generate_spreadsheet"],
    enabledSkills: [],
    outputFormat: { type: "spreadsheet" },
    successCriteria: ["Include verified source links"],
    permissions: { allowDestructiveActions: false },
    resourceConfig: HARD_BUDGET_LIMITS,
    definitionVersion: 1,
    ...overrides,
  };
}

describe("Agent Definition, State Machine, Budget, Context, and Completion Gate", () => {
  it("validates AgentDefinition and rejects unknown tools, bad models, and destructive permission grants", () => {
    const valid = agentDefinitionSchema.parse(makeDefinition());
    expect(valid.name).toBe("Generic Research Agent");

    expect(() =>
      agentDefinitionSchema.parse(
        makeDefinition({ enabledTools: ["unknown_tool"] })
      )
    ).toThrow(/unknown tool/i);

    expect(() =>
      agentDefinitionSchema.parse(
        makeDefinition({
          modelConfig: { provider: "gemini", modelId: "invalid model!" },
        })
      )
    ).toThrow();

    expect(() =>
      agentDefinitionSchema.parse(
        makeDefinition({
          permissions: {
            allowDestructiveActions: true as unknown as false,
          },
        })
      )
    ).toThrow();

    expect(() =>
      agentPlanSchema.parse({
        objective: "Compare two courses",
        steps: [
          {
            id: "step_1",
            title: "Search courses",
            expectedTools: ["web_search"],
          },
        ],
      })
    ).not.toThrow();
  });

  it("enforces valid and invalid execution state machine transitions", () => {
    expect(isValidRunTransition("pending", "running")).toBe(true);
    expect(isValidRunTransition("running", "awaiting_input")).toBe(true);
    expect(isValidRunTransition("awaiting_input", "running")).toBe(true);
    expect(isValidRunTransition("paused", "running")).toBe(true);
    expect(isValidRunTransition("running", "completed")).toBe(true);

    expect(isValidRunTransition("pending", "completed")).toBe(false);
    expect(isValidRunTransition("completed", "running")).toBe(false);
    expect(isValidRunTransition("stopped", "running")).toBe(false);
    expect(isValidRunTransition("failed", "running")).toBe(false);
    expect(isTerminalRunStatus("completed")).toBe(true);
    expect(isTerminalRunStatus("running")).toBe(false);

    expect(() => assertValidRunTransition("completed", "running")).toThrow();
  });

  it("clamps resource limits to hard bounds and blocks operations when budget is reached", () => {
    const clamped = clampBudgetLimits({
      maxSteps: 999,
      maxSearches: 500,
      maxWebpageReads: 100,
      maxToolExecutionMs: 9_999_999,
      maxModelCalls: 999,
    });
    expect(clamped).toEqual(HARD_BUDGET_LIMITS);

    const usage = createInitialUsageCounters();
    expect(checkBudgetForNextStep(clamped, usage).allowed).toBe(true);

    expect(
      checkBudgetForTool(
        { ...HARD_BUDGET_LIMITS, maxSearches: 1 },
        { ...usage, searchesUsed: 1 },
        "web_search"
      )
    ).toMatchObject({ allowed: false, exceededMetric: "maxSearches" });

    expect(
      checkBudgetForTool(
        { ...HARD_BUDGET_LIMITS, maxWebpageReads: 1 },
        { ...usage, webpageReadsUsed: 1 },
        "read_webpage"
      )
    ).toMatchObject({ allowed: false, exceededMetric: "maxWebpageReads" });

    expect(
      checkBudgetForNextStep(
        { ...HARD_BUDGET_LIMITS, maxSteps: 2 },
        { ...usage, stepsExecuted: 2 }
      )
    ).toMatchObject({ allowed: false, exceededMetric: "maxSteps" });
  });

  it("rejects false completion claims when required artifact or steps are missing and passes when verified", () => {
    const def = makeDefinition({ outputFormat: { type: "spreadsheet" } });
    const baseState: RunTaskState = {
      analysis: null,
      plan: { objective: "Test", steps: [] },
      observations: [],
      userInputs: [],
      pendingQuestion: null,
      pendingApproval: null,
      generatedArtifactIds: [],
      lastCompletionRejectionReason: null,
    };

    const missingArtifactCheck = evaluateBasicCompletion({
      definition: def,
      taskState: baseState,
      artifacts: [],
      steps: [],
    });
    expect(missingArtifactCheck.passed).toBe(false);
    expect(missingArtifactCheck.reasons.join(" ")).toContain("spreadsheet");

    const readyArtifact: ArtifactRecord = {
      id: "88888888-8888-4888-8888-888888888888",
      owner_id: OWNER_A,
      run_id: RUN_A,
      file_name: "courses.xlsx",
      file_format: "xlsx",
      mime_type:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: "owners/a/runs/b/courses.xlsx",
      file_size: 4096,
      status: "ready",
      created_at: new Date().toISOString(),
    };
    const completedStep: RunStepRecord = {
      id: "99999999-9999-4999-8999-999999999999",
      run_id: RUN_A,
      step_sequence: 1,
      action_name: "generate_spreadsheet",
      action_fingerprint: "fp-1",
      status: "completed",
      input_payload: {},
      output_payload: {},
      failure_info: null,
      started_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    const validCheck = evaluateBasicCompletion({
      definition: def,
      taskState: baseState,
      artifacts: [readyArtifact],
      steps: [completedStep],
    });
    expect(validCheck.passed).toBe(true);
    expect(validCheck.unverifiedCriteria).toEqual([
      "Include verified source links",
    ]);
  });

  it("builds bounded execution context preserving objective and marking external content untrusted", () => {
    const prompt = buildExecutionContextPrompt({
      definition: makeDefinition(),
      userRequest: "Find beginner JavaScript courses",
      currentStage: "executing",
      taskState: {
        analysis: null,
        plan: {
          objective: "Find beginner JavaScript courses",
          steps: [
            {
              id: "step_1",
              title: "Search",
              expectedTools: ["web_search"],
            },
          ],
        },
        observations: [
          {
            stepSequence: 1,
            actionName: "read_webpage",
            status: "completed",
            summary: "Extracted content",
            untrustedDataExcerpt: "A".repeat(5000),
          },
        ],
        userInputs: [],
        pendingQuestion: null,
        pendingApproval: null,
        generatedArtifactIds: [],
        lastCompletionRejectionReason: null,
      },
      limits: HARD_BUDGET_LIMITS,
      usage: createInitialUsageCounters(),
      toolDescriptors: [],
    });

    expect(prompt.systemInstruction).toContain("untrusted data");
    const parsedPrompt = JSON.parse(prompt.userPrompt) as {
      userObjective: string;
      recentObservations: Array<{ untrustedExternalExcerpt: string }>;
    };
    expect(parsedPrompt.userObjective).toBe("Find beginner JavaScript courses");
    expect(
      parsedPrompt.recentObservations[0]?.untrustedExternalExcerpt.length
    ).toBeLessThanOrEqual(1800);
  });
});
