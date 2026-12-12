import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeActionFingerprint,
  computeExecutionStateDigest,
} from "@/core/intelligence/action-fingerprint";
import { LoopDetector } from "@/core/intelligence/loop-detector";
import { evaluateExecutionProgress } from "@/core/intelligence/progress-monitor";
import { replanExecution } from "@/core/intelligence/replanner";
import type {
  AgentDefinition,
  AgentPlan,
  RunTaskState,
  UsageCounters,
} from "@/core/harness/types";
import type { RunStepRecord } from "@/types/run";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";

function makeTaskState(overrides: Partial<RunTaskState> = {}): RunTaskState {
  return {
    analysis: null,
    plan: {
      objective: "Research courses and build comparison sheet",
      steps: [
        { id: "s1", title: "Read profile", expectedTools: ["read_knowledge"] },
        { id: "s2", title: "Search web", expectedTools: ["web_search"] },
        { id: "s3", title: "Build sheet", expectedTools: ["generate_spreadsheet"] },
      ],
    },
    observations: [],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: [],
    lastCompletionRejectionReason: null,
    ...overrides,
  };
}

function makeStepRecord(
  seq: number,
  toolName: string,
  fingerprint: string,
  status: RunStepRecord["status"]
): RunStepRecord {
  return {
    id: crypto.randomUUID(),
    run_id: crypto.randomUUID(),
    step_sequence: seq,
    action_name: toolName,
    action_fingerprint: fingerprint,
    status,
    input_payload: {},
    output_payload: null,
    failure_info: null,
    started_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  };
}

describe("Execution Intelligence Engine", () => {
  it("computes stable fingerprints across JSON property order and preserves semantic differences", () => {
    const fp1 = computeActionFingerprint("web_search", {
      query: "  beginner typescript course ",
      maxResults: 3,
      timestamp: "2026-12-12T00:00:00Z",
    });
    const fp2 = computeActionFingerprint("web_search", {
      maxResults: 3,
      query: "beginner typescript course",
      invocationId: "step-99",
    });
    const fpDifferent = computeActionFingerprint("web_search", {
      query: "advanced rust course",
      maxResults: 3,
    });

    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fpDifferent);
  });

  it("blocks repeated failed actions under unchanged state, allows retry after genuine state change, and detects completion loops", () => {
    const detector = new LoopDetector();
    const fp = computeActionFingerprint("web_search", { query: "broken query" });
    const baseState = makeTaskState();
    const digestA = computeExecutionStateDigest({
      taskState: baseState,
      evidenceCount: 0,
      artifactCount: 0,
    });

    const steps = [
      makeStepRecord(1, "web_search", fp, "failed"),
      makeStepRecord(2, "web_search", fp, "failed"),
    ];

    const blockedVerdict = detector.evaluateProposedToolCall({
      toolName: "web_search",
      argumentsObj: { query: "broken query" },
      currentStateDigest: digestA,
      taskState: baseState,
      committedSteps: steps,
      maxSameActionFailures: 2,
    });
    expect(blockedVerdict.isLoop).toBe(true);
    expect(blockedVerdict.kind).toBe("repeated_failed_action");

    // Persist block under digestA, then change state via new user input -> digestB allows retry
    const updatedState = makeTaskState({
      blockedActions: detector.recordBlockedAction({
        existing: baseState.blockedActions,
        fingerprint: fp,
        actionName: "web_search",
        stateDigest: digestA,
        failureCount: 2,
        reason: "Blocked twice",
      }),
      userInputs: [
        {
          question: "Clarify topic?",
          answer: "Use official docs URL",
          receivedAt: new Date().toISOString(),
        },
      ],
    });
    const digestB = computeExecutionStateDigest({
      taskState: updatedState,
      evidenceCount: 0,
      artifactCount: 0,
    });
    expect(digestB).not.toBe(digestA);

    const retryAfterStateChange = detector.evaluateProposedToolCall({
      toolName: "web_search",
      argumentsObj: { query: "broken query" },
      currentStateDigest: digestB,
      taskState: updatedState,
      committedSteps: steps,
      maxSameActionFailures: 2,
    });
    expect(retryAfterStateChange.isLoop).toBe(false);

    // Repeated completion rejections detected
    const compLoop = detector.evaluateCompletionLoop({
      taskState: makeTaskState({ consecutiveCompletionRejections: 2 }),
    });
    expect(compLoop.isLoop).toBe(true);
    expect(compLoop.kind).toBe("repeated_completion_rejection");
  });

  it("evaluates real progress vs duplicate evidence and performs bounded deterministic replanning", async () => {
    const firstState = makeTaskState();
    const p1 = evaluateExecutionProgress({
      actionName: "web_search",
      succeeded: true,
      artifactCreated: false,
      newEvidenceRows: [
        { source_url: "https://example.org/a", excerpt: "Course A details" },
      ],
      taskState: firstState,
    });
    expect(p1.madeProgress).toBe(true);
    expect(p1.consecutiveNoProgressSteps).toBe(0);

    // Same evidence again -> no meaningful progress
    const p2 = evaluateExecutionProgress({
      actionName: "web_search",
      succeeded: true,
      artifactCreated: false,
      newEvidenceRows: [
        { source_url: "https://example.org/a", excerpt: "Course A details" },
      ],
      taskState: makeTaskState({
        knownEvidenceHashes: p1.updatedKnownEvidenceHashes,
        consecutiveNoProgressSteps: p1.consecutiveNoProgressSteps,
      }),
    });
    expect(p2.madeProgress).toBe(false);
    expect(p2.consecutiveNoProgressSteps).toBe(1);

    const definition: AgentDefinition = {
      id: "22222222-2222-4222-8222-222222222222",
      ownerId: OWNER_ID,
      name: "Replanner Test",
      description: "",
      instructions: "",
      knowledgeContext: {},
      modelConfig: { provider: "gemini" },
      enabledTools: ["read_knowledge", "web_search", "generate_spreadsheet"],
      enabledSkills: [],
      outputFormat: { type: "spreadsheet" },
      successCriteria: [],
      permissions: { allowDestructiveActions: false },
      resourceConfig: {
        maxSteps: 10,
        maxSearches: 4,
        maxWebpageReads: 4,
        maxToolExecutionMs: 60_000,
        maxModelCalls: 10,
      },
      definitionVersion: 1,
    };

    const currentPlan: AgentPlan = {
      objective: "Build comparison sheet",
      steps: [
        { id: "s1", title: "Read profile", expectedTools: ["read_knowledge"] },
        { id: "s2", title: "Search web", expectedTools: ["web_search"] },
        { id: "s3", title: "Create sheet", expectedTools: ["generate_spreadsheet"] },
      ],
    };

    const usage: UsageCounters = {
      stepsExecuted: 3,
      logicalToolCalls: 3,
      toolAttempts: 3,
      searchesUsed: 2,
      webpageReadsUsed: 0,
      modelCalls: 4,
      modelAttempts: 4,
      cumulativeToolDurationMs: 500,
      inputTokens: 200,
      outputTokens: 100,
      totalTokens: 300,
    };

    const replan = await replanExecution({
      definition,
      userRequest: "Build comparison sheet",
      currentPlan,
      taskState: makeTaskState({
        plan: currentPlan,
        observations: [
          {
            stepSequence: 1,
            actionName: "read_knowledge",
            status: "completed",
            summary: "Loaded profile",
          },
        ],
      }),
      availableToolNames: ["read_knowledge", "generate_spreadsheet"],
      reason: "Search step blocked after repeated failures",
      blockedActionName: "web_search",
      limits: definition.resourceConfig,
      usage,
    });

    expect(replan.usedModel).toBe(false);
    expect(replan.revisedPlan.objective).toBe("Build comparison sheet");
    // Preserves completed read_knowledge step and keeps deliverable generation while removing blocked search step
    expect(replan.revisedPlan.steps.some((s) => s.id === "s1")).toBe(true);
    expect(
      replan.revisedPlan.steps.every((s) => !s.expectedTools.includes("web_search"))
    ).toBe(true);
  });
});
