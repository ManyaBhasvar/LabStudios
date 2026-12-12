import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CheckpointManager } from "@/core/checkpoints/manager";
import { validateCheckpointForResume } from "@/core/checkpoints/validator";
import { compileDynamicHarness } from "@/core/harness/compiler";
import { createExtendedUsageCounters, enforceMonotonicUsage } from "@/core/resources/usage-tracker";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { createDefaultToolRegistry } from "@/tools/index";
import type { ArtifactRecord } from "@/types/artifact";
import type { CheckpointRecord, RunRecord, RunStepRecord } from "@/types/run";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const AGENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildAgentSnapshot(ownerId = OWNER_A): Record<string, unknown> {
  return {
    id: AGENT_ID,
    owner_id: ownerId,
    name: "Checkpoint Test Agent",
    description: "Validates checkpoint invariants.",
    instructions: "Research carefully and summarize findings.",
    knowledge_context: { topic: "STEM scholarships" },
    model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
    enabled_tools: ["read_knowledge", "web_search", "read_webpage", "generate_report"],
    enabled_skills: ["web_research"],
    output_format: { type: "markdown" },
    success_criteria: ["Deliver a verified report"],
    permissions: { allowDestructiveActions: false },
    resource_config: {
      maxSteps: 12,
      maxSearches: 6,
      maxWebpageReads: 6,
      maxToolExecutionMs: 120000,
      maxModelCalls: 18,
    },
    template_id: null,
    definition_version: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function buildRunRecord(overrides: Partial<RunRecord> = {}): RunRecord {
  const now = new Date().toISOString();
  return {
    id: RUN_ID,
    owner_id: OWNER_A,
    agent_id: AGENT_ID,
    agent_definition_snapshot: buildAgentSnapshot(),
    user_request: "Find verified STEM scholarships in India.",
    status: "paused",
    current_stage: "executing",
    harness_config: {},
    harness_config_version: 1,
    execution_budgets: { maxSteps: 12 },
    usage_counters: createExtendedUsageCounters() as unknown as Record<string, unknown>,
    total_steps: 2,
    total_tokens: 450,
    total_tool_calls: 2,
    cancellation_requested: false,
    execution_lease_token: null,
    execution_lease_expires_at: null,
    started_at: now,
    completed_at: null,
    error_info: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function buildValidTaskState(artifactIds: string[] = []): Record<string, unknown> {
  return {
    analysis: {
      objective: "Find verified STEM scholarships in India.",
      requiredOutcome: "Markdown report",
      relevantContext: [],
      missingInformation: [],
      applicableTools: ["web_search", "read_webpage", "generate_report"],
      expectedDeliverable: "markdown",
      successCriteria: ["Deliver a verified report"],
    },
    plan: {
      objective: "Find verified STEM scholarships in India.",
      steps: [{ id: "step_1", title: "Search sources", expectedTools: ["web_search"] }],
    },
    observations: [
      {
        stepSequence: 1,
        actionName: "web_search",
        status: "completed",
        summary: "Found 3 candidate sources.",
      },
    ],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: artifactIds,
    lastCompletionRejectionReason: null,
  };
}

function buildCheckpoint(overrides: Partial<CheckpointRecord> = {}): CheckpointRecord {
  return {
    id: crypto.randomUUID(),
    run_id: RUN_ID,
    checkpoint_sequence: 2,
    completed_step_index: 2,
    execution_state: "paused",
    harness_config: {},
    task_state: buildValidTaskState(),
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("CheckpointValidator & CheckpointManager", () => {
  it("accepts a structurally sound, owner-matching checkpoint preserving invariants", () => {
    const registry = createDefaultToolRegistry();
    const run = buildRunRecord();
    const compiled = compileDynamicHarness({
      definition: {
        id: AGENT_ID,
        ownerId: OWNER_A,
        name: "Checkpoint Test Agent",
        description: "Validates checkpoint invariants.",
        instructions: "Research carefully and summarize findings.",
        knowledgeContext: { topic: "STEM scholarships" },
        modelConfig: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
        enabledTools: ["read_knowledge", "web_search", "read_webpage", "generate_report"],
        enabledSkills: ["web_research"],
        outputFormat: { type: "markdown" },
        successCriteria: ["Deliver a verified report"],
        permissions: { allowDestructiveActions: false },
        resourceConfig: {
          maxSteps: 12,
          maxSearches: 6,
          maxWebpageReads: 6,
          maxToolExecutionMs: 120000,
          maxModelCalls: 18,
        },
        definitionVersion: 1,
      },
      userRequest: run.user_request,
      taskState: {
        analysis: null,
        plan: null,
        observations: [],
        userInputs: [],
        pendingQuestion: null,
        pendingApproval: null,
        generatedArtifactIds: [],
        lastCompletionRejectionReason: null,
      },
      registry,
      limits: {
        maxSteps: 12,
        maxSearches: 6,
        maxWebpageReads: 6,
        maxToolExecutionMs: 120000,
        maxModelCalls: 18,
      },
    });

    const cp = buildCheckpoint({
      harness_config: compiled as unknown as Record<string, unknown>,
    });

    const result = validateCheckpointForResume({
      checkpoint: cp,
      run,
      expectedOwnerId: OWNER_A,
      allCheckpoints: [
        buildCheckpoint({ checkpoint_sequence: 1, completed_step_index: 0 }),
        cp,
      ],
    });

    expect(result.valid).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.definition?.ownerId).toBe(OWNER_A);
  });

  it("rejects cross-owner, cross-run, and corrupt checkpoint structures", () => {
    const run = buildRunRecord();
    const cp = buildCheckpoint({
      run_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      task_state: { broken: true },
    });

    const result = validateCheckpointForResume({
      checkpoint: cp,
      run,
      expectedOwnerId: OWNER_B,
    });

    expect(result.valid).toBe(false);
    expect(result.violations.some((v) => v.includes("owner mismatch"))).toBe(true);
    expect(result.violations.some((v) => v.includes("does not belong to target run"))).toBe(true);
    expect(result.violations.some((v) => v.includes("structural schema"))).toBe(true);
  });

  it("rejects regressed step sequences, duplicate committed step sequences, and unauthorized artifacts", () => {
    const artId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const run = buildRunRecord({ total_steps: 2 });
    const prev = buildCheckpoint({ checkpoint_sequence: 1, completed_step_index: 3 });
    const bad = buildCheckpoint({
      checkpoint_sequence: 2,
      completed_step_index: 1,
      task_state: buildValidTaskState([artId]),
    });

    const dupSteps: RunStepRecord[] = [
      {
        id: crypto.randomUUID(),
        run_id: RUN_ID,
        step_sequence: 1,
        action_name: "web_search",
        action_fingerprint: "fp1",
        status: "completed",
        input_payload: {},
        output_payload: {},
        failure_info: null,
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        run_id: RUN_ID,
        step_sequence: 1,
        action_name: "web_search",
        action_fingerprint: "fp2",
        status: "completed",
        input_payload: {},
        output_payload: {},
        failure_info: null,
        started_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ];

    const foreignArtifact: ArtifactRecord = {
      id: artId,
      owner_id: OWNER_B,
      run_id: RUN_ID,
      file_name: "report.md",
      file_format: "md",
      mime_type: "text/markdown",
      storage_reference: "other/path.md",
      file_size: 100,
      status: "ready",
      created_at: new Date().toISOString(),
    };

    const result = validateCheckpointForResume({
      checkpoint: bad,
      run,
      expectedOwnerId: OWNER_A,
      allCheckpoints: [prev, bad],
      committedSteps: dupSteps,
      artifacts: [foreignArtifact],
    });

    expect(result.valid).toBe(false);
    expect(result.violations.some((v) => v.includes("regressed completed_step_index"))).toBe(true);
    expect(result.violations.some((v) => v.includes("Duplicate committed step"))).toBe(true);
    expect(result.violations.some((v) => v.includes("missing or unauthorized artifact"))).toBe(true);
  });

  it("rejects checkpoint harness configurations that alter protected original objective or tools", () => {
    const registry = createDefaultToolRegistry();
    const restrictedSnapshot = buildAgentSnapshot();
    restrictedSnapshot.enabled_tools = ["web_search", "generate_report"];
    const run = buildRunRecord({ agent_definition_snapshot: restrictedSnapshot });
    const baseCfg = compileDynamicHarness({
      definition: {
        id: AGENT_ID,
        ownerId: OWNER_A,
        name: "Checkpoint Test Agent",
        description: "Validates checkpoint invariants.",
        instructions: "Research carefully and summarize findings.",
        knowledgeContext: {},
        modelConfig: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
        enabledTools: ["web_search", "generate_report"],
        enabledSkills: [],
        outputFormat: { type: "markdown" },
        successCriteria: ["Deliver a verified report"],
        permissions: { allowDestructiveActions: false },
        resourceConfig: {
          maxSteps: 12,
          maxSearches: 6,
          maxWebpageReads: 6,
          maxToolExecutionMs: 120000,
          maxModelCalls: 18,
        },
        definitionVersion: 1,
      },
      userRequest: run.user_request,
      taskState: {
        analysis: null,
        plan: null,
        observations: [],
        userInputs: [],
        pendingQuestion: null,
        pendingApproval: null,
        generatedArtifactIds: [],
        lastCompletionRejectionReason: null,
      },
      registry,
      limits: {
        maxSteps: 12,
        maxSearches: 6,
        maxWebpageReads: 6,
        maxToolExecutionMs: 120000,
        maxModelCalls: 18,
      },
    });

    const tamperedDisallowedTool = {
      ...baseCfg,
      activeTools: ["web_search", "read_webpage"],
    };

    const resultDisallowed = validateCheckpointForResume({
      checkpoint: buildCheckpoint({
        harness_config: tamperedDisallowedTool as unknown as Record<string, unknown>,
      }),
      run,
      expectedOwnerId: OWNER_A,
    });

    expect(resultDisallowed.valid).toBe(false);
    expect(resultDisallowed.violations.some((v) => v.includes("read_webpage"))).toBe(true);

    const tamperedDestructiveTool = {
      ...baseCfg,
      activeTools: ["web_search", "delete_artifact"],
    };

    const resultDestructive = validateCheckpointForResume({
      checkpoint: buildCheckpoint({
        harness_config: tamperedDestructiveTool as unknown as Record<string, unknown>,
      }),
      run,
      expectedOwnerId: OWNER_A,
    });

    expect(resultDestructive.valid).toBe(false);
    expect(
      resultDestructive.violations.some((v) => v.includes("failed validation"))
    ).toBe(true);
  });

  it("CheckpointManager refuses older fallback checkpoint if later committed steps exist, and allows safe fallback otherwise", async () => {
    const run = buildRunRecord({ total_steps: 2 });
    const cp1 = buildCheckpoint({
      checkpoint_sequence: 1,
      completed_step_index: 1,
    });
    const cp2Corrupt = buildCheckpoint({
      checkpoint_sequence: 2,
      completed_step_index: 2,
      task_state: { malformed: true },
    });

    const makeMockClient = (steps: RunStepRecord[]) =>
      ({
        from(table: string) {
          const builder = {
            select: () => builder,
            eq: () => builder,
            order: () => builder,
            then: (onf: (res: { data: unknown; error: null }) => unknown) => {
              if (table === "runs") return Promise.resolve({ data: run, error: null }).then(onf);
              if (table === "checkpoints")
                return Promise.resolve({ data: [cp1, cp2Corrupt], error: null }).then(onf);
              if (table === "run_steps")
                return Promise.resolve({ data: steps, error: null }).then(onf);
              return Promise.resolve({ data: [], error: null }).then(onf);
            },
            maybeSingle: async () => ({ data: run, error: null }),
          };
          return builder;
        },
      }) as unknown as SupabaseClient;

    const mockStorage = {
      listArtifactsForRun: async () => [],
    } as unknown as PrivateArtifactStorageService;

    const mgr = new CheckpointManager();

    // Case 1: Later committed step #2 exists after cp1 (completed_step_index = 1) -> unsafe to roll back
    const blocked = await mgr.loadAndValidateForResume({
      client: makeMockClient([
        {
          id: crypto.randomUUID(),
          run_id: RUN_ID,
          step_sequence: 2,
          action_name: "generate_report",
          action_fingerprint: "fp2",
          status: "completed",
          input_payload: {},
          output_payload: {},
          failure_info: null,
          started_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
      ]),
      artifactStorage: mockStorage,
      run,
      ownerId: OWNER_A,
    });

    expect(blocked.usedFallbackOlderCheckpoint).toBe(true);
    expect(blocked.laterCommittedStepsExist).toBe(true);
    expect(blocked.valid).toBe(false);

    // Case 2: Only step #1 committed -> cp1 fallback is safe
    const safe = await mgr.loadAndValidateForResume({
      client: makeMockClient([
        {
          id: crypto.randomUUID(),
          run_id: RUN_ID,
          step_sequence: 1,
          action_name: "web_search",
          action_fingerprint: "fp1",
          status: "completed",
          input_payload: {},
          output_payload: {},
          failure_info: null,
          started_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
      ]),
      artifactStorage: mockStorage,
      run,
      ownerId: OWNER_A,
    });

    expect(safe.usedFallbackOlderCheckpoint).toBe(true);
    expect(safe.laterCommittedStepsExist).toBe(false);
    expect(safe.valid).toBe(true);
    expect(safe.checkpoint?.checkpoint_sequence).toBe(1);
  });

  it("enforces strictly monotonic usage counters across state restoration", () => {
    const merged = enforceMonotonicUsage(
      {
        ...createExtendedUsageCounters(),
        stepsExecuted: 4,
        searchesUsed: 3,
        totalTokens: 2500,
        recoveryOperationsUsed: 2,
        totalArtifactBytes: 4096,
      },
      {
        ...createExtendedUsageCounters(),
        stepsExecuted: 2,
        searchesUsed: 4,
        totalTokens: 1200,
        recoveryOperationsUsed: 1,
        totalArtifactBytes: 2048,
      }
    );

    expect(merged.stepsExecuted).toBe(4);
    expect(merged.searchesUsed).toBe(4);
    expect(merged.totalTokens).toBe(2500);
    expect(merged.recoveryOperationsUsed).toBe(2);
    expect(merged.totalArtifactBytes).toBe(4096);
  });
});
