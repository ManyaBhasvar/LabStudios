import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeSearchQueryKey,
} from "@/core/intelligence/action-fingerprint";
import { LoopDetector } from "@/core/intelligence/loop-detector";
import type { RunTaskState } from "@/core/harness/types";
import type { RunStepRecord } from "@/types/run";

const NOW = "2026-06-15T10:00:00.000Z";

function makeTaskState(overrides: Partial<RunTaskState> = {}): RunTaskState {
  return {
    analysis: null,
    plan: null,
    observations: [],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: [],
    lastCompletionRejectionReason: null,
    blockedActions: [],
    consecutiveNoProgressSteps: 0,
    ...overrides,
  };
}

let sequence = 0;
function searchStep(query: string): RunStepRecord {
  sequence += 1;
  return {
    id: crypto.randomUUID(),
    run_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    step_sequence: sequence,
    action_name: "web_search",
    action_fingerprint: `web_search:${sequence}`,
    status: "completed",
    input_payload: { query },
    output_payload: {},
    failure_info: null,
    started_at: NOW,
    completed_at: NOW,
    created_at: NOW,
  };
}

function evaluate(params: {
  query: string;
  steps: RunStepRecord[];
  state?: Partial<RunTaskState>;
}) {
  return new LoopDetector().evaluateProposedToolCall({
    toolName: "web_search",
    argumentsObj: { query: params.query },
    currentStateDigest: "digest-current",
    taskState: makeTaskState(params.state),
    committedSteps: params.steps,
  });
}

describe("R4 CP22 — semantic research repetition detection", () => {
  it("normalizes equivalent wording into one intent key", () => {
    expect(computeSearchQueryKey("Find two beginner-friendly free JavaScript courses")).toBe(
      computeSearchQueryKey("free JavaScript courses for beginners")
    );
  });

  it("keeps genuinely different requests distinct", () => {
    expect(computeSearchQueryKey("Odin Project JavaScript course pricing")).not.toBe(
      computeSearchQueryKey("Odin Project JavaScript course duration")
    );
  });

  it("detects an exact duplicate query", () => {
    const query = "free beginner JavaScript courses";
    const verdict = evaluate({ query, steps: [searchStep(query), searchStep(query)] });
    expect(verdict.isLoop).toBe(true);
    expect(verdict.kind).toBe("duplicate_no_progress");
  });

  it("detects an equivalent reworded query without blocking different attributes", () => {
    const steps = [
      searchStep("free beginner JavaScript courses"),
      searchStep("beginner-friendly free JavaScript course options"),
    ];
    const reworded = evaluate({ query: "JavaScript courses free for beginners", steps });
    expect(reworded.isLoop).toBe(true);

    const differentAttribute = evaluate({
      query: "Odin Project JavaScript course duration",
      steps,
    });
    expect(differentAttribute.isLoop).toBe(false);
  });

  it("does not block a different query targeting a missing attribute", () => {
    const steps = [searchStep("freeCodeCamp JavaScript certification"), searchStep("freeCodeCamp JavaScript certification")];
    const verdict = evaluate({ query: "freeCodeCamp JavaScript certification hours", steps });
    expect(verdict.isLoop).toBe(false);
  });

  it("does not block the first search for a new entity on an existing domain", () => {
    const steps = [searchStep("Odin Project JavaScript course"), searchStep("Odin Project JavaScript course")];
    const verdict = evaluate({ query: "freeCodeCamp JavaScript course", steps });
    expect(verdict.isLoop).toBe(false);
  });

  it("allows the first follow-up attempt after one equivalent search", () => {
    const verdict = evaluate({
      query: "JavaScript courses free for beginners",
      steps: [searchStep("free beginner JavaScript courses")],
      state: { consecutiveNoProgressSteps: 1 },
    });
    expect(verdict.isLoop).toBe(false);
  });

  it("stays quiet when the research budget is already exhausted elsewhere", () => {
    const steps: RunStepRecord[] = [];
    const verdict = evaluate({ query: "find scholarships", steps });
    expect(verdict.isLoop).toBe(false);
    expect(verdict.occurrences).toBe(0);
  });
});
