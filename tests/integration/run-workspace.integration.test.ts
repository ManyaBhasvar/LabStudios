import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import { createAgentForOwner, deleteAgentForOwner, updateAgentForOwner } from "@/lib/database/agents";
import { DatabaseError } from "@/lib/database/errors";
import { AgentRunValidationError } from "@/lib/runs/api-helpers";
import { listRunEventsIncrementalForOwner } from "@/lib/runs/run-read-model";
import {
  advanceWorkspaceRun,
  createWorkspaceRun,
  getWorkspaceRunForOwner,
  pauseWorkspaceRun,
  resumeWorkspaceRun,
  stopWorkspaceRun,
  submitWorkspaceRunInput,
} from "@/lib/runs/run-service";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { AIGateway } from "@/providers/gateway";
import { ModelRegistry } from "@/providers/model-registry";
import { ProviderRegistry } from "@/providers/registry";
import type {
  AIModelDescriptor,
  AIProvider,
  AIRequest,
  AIResponse,
  StructuredAIRequest,
} from "@/providers/types";
import { createDefaultToolGateway } from "@/tools/index";

function createCountingFixtureOrchestrator(params: {
  decisions: unknown[];
}) {
  const client = createServerSupabaseClient();
  let decisionIndex = 0;
  let modelCallCount = 0;

  const mockProvider: AIProvider = {
    id: "gemini",
    async generateText(request: AIRequest): Promise<AIResponse<string>> {
      modelCallCount += 1;
      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: "ok",
        finishReason: "stop",
        usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
        durationMs: 5,
        requestId: request.requestId ?? "fixture-txt",
        attemptCount: 1,
      };
    },
    async generateStructured<TOutput>(
      request: StructuredAIRequest<TOutput>
    ): Promise<AIResponse<TOutput>> {
      modelCallCount += 1;
      let payload: unknown;

      if (request.schemaName === "task_analysis") {
        payload = {
          objective: "Compare beginner JavaScript courses",
          requiredOutcome: "Verified Markdown course comparison",
          relevantContextSummary: "Focus on reputable public courses.",
          missingInformation: [],
          applicableTools: ["read_knowledge", "web_search", "generate_report"],
          expectedDeliverable: "markdown",
          derivedSuccessCriteria: ["Generate a verified Markdown report"],
        };
      } else if (request.schemaName === "execution_plan") {
        payload = {
          objective: "Compare beginner JavaScript courses",
          steps: [
            {
              id: "step_1",
              title: "Read knowledge context",
              expectedTools: ["read_knowledge"],
            },
            {
              id: "step_2",
              title: "Generate course report",
              expectedTools: ["generate_report"],
            },
          ],
        };
      } else {
        const nextDecision =
          params.decisions[Math.min(decisionIndex, params.decisions.length - 1)];
        decisionIndex += 1;
        payload = nextDecision;
      }

      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: request.schema.parse(payload),
        finishReason: "stop",
        usage: { inputTokens: 120, outputTokens: 40, totalTokens: 160 },
        durationMs: 12,
        requestId: request.requestId ?? `fixture-req-${modelCallCount}`,
        attemptCount: 1,
      };
    },
    async listModels(): Promise<AIModelDescriptor[]> {
      return [];
    },
  };

  const providerRegistry = new ProviderRegistry().register(mockProvider);
  const modelRegistry = new ModelRegistry({
    GEMINI_API_KEY: "fixture-gemini-key",
    GEMINI_MODEL_ID: "gemini-3.5-flash-lite",
  });

  const aiGateway = new AIGateway({ providerRegistry, modelRegistry });
  const toolGateway = createDefaultToolGateway({
    webSearch: { env: { TAVILY_API_KEY: "tvly-fixture-key" } },
    webpageReader: { env: { TAVILY_API_KEY: "tvly-fixture-key" } },
  });
  const orchestrator = new CoreAgentOrchestrator({
    supabaseClient: client,
    aiGateway,
    toolGateway,
    executionMode: "dynamic",
  });

  return {
    client,
    orchestrator,
    getModelCallCount: () => modelCallCount,
  };
}

describe("Checkpoint 12 Run Workspace secure API & orchestrator integration", () => {
  it("enforces run lifecycle, idempotency, owner isolation, concurrency, pause/resume/stop, input, approval halt, quotas, and safe DTO projection", async () => {
    const client = createServerSupabaseClient();
    const ownerA = crypto.randomUUID();
    const ownerB = crypto.randomUUID();
    const createdAgentIds: string[] = [];

    try {
      const agent = await createAgentForOwner(client, ownerA, {
        name: "Workspace Test Course Agent",
        description: "Tests secure workspace execution",
        instructions: "Read knowledge and generate a markdown report.",
        knowledge_context: { notes: "Beginner JavaScript curriculum" },
        model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
        enabled_tools: ["read_knowledge", "generate_report"],
        enabled_skills: ["web_research"],
        output_format: { type: "markdown" },
        success_criteria: ["Generate a verified markdown file"],
        permissions: { allowDestructiveActions: false },
      });
      createdAgentIds.push(agent.id);

      const fixture = createCountingFixtureOrchestrator({
        decisions: [
          {
            type: "call_tool",
            toolName: "read_knowledge",
            arguments: { section: "all" },
            summary: "Load agent knowledge context",
          },
          {
            type: "ask_user",
            question: "Should I prioritize interactive tutorials?",
          },
          {
            type: "call_tool",
            toolName: "generate_report",
            arguments: {
              filename: "course-comparison.md",
              title: "Beginner JavaScript Course Summary",
              summary: "Compared structured introductory JS resources.",
              sections: [
                {
                  heading: "JavaScript Fundamentals Curriculum",
                  content:
                    "Beginner JavaScript curriculum compiled from saved workspace knowledge.",
                },
              ],
            },
            summary: "Generate markdown course comparison report",
          },
          {
            type: "finish",
            summary: "Completed course summary report.",
          },
        ],
      });

      // 17. Reject client-selected Basic Harness execution mode / privileged fields
      await expect(
        createWorkspaceRun(
          ownerA,
          {
            agentId: agent.id,
            objective: "Should fail privileged override",
            executionMode: "basic",
          },
          { client, orchestrator: fixture.orchestrator }
        )
      ).rejects.toThrowError(AgentRunValidationError);

      // 1 & 3. Start run + idempotent replay with clientSubmissionId
      const submissionId = crypto.randomUUID();
      const firstCreate = await createWorkspaceRun(
        ownerA,
        {
          agentId: agent.id,
          objective: "Find beginner JavaScript courses",
          clientSubmissionId: submissionId,
        },
        { client, orchestrator: fixture.orchestrator }
      );
      expect(firstCreate.created).toBe(true);
      const runId = firstCreate.run.id;

      const replayCreate = await createWorkspaceRun(
        ownerA,
        {
          agentId: agent.id,
          objective: "Find beginner JavaScript courses",
          clientSubmissionId: submissionId,
        },
        { client, orchestrator: fixture.orchestrator }
      );
      expect(replayCreate.created).toBe(false);
      expect(replayCreate.run.id).toBe(runId);

      // 2. Mutating agent does NOT affect existing run's snapshot
      await updateAgentForOwner(client, ownerA, agent.id, {
        name: "Mutated Later",
      });
      const fetchedAfterEdit = await getWorkspaceRunForOwner(ownerA, runId, {
        client,
      });
      expect(fetchedAfterEdit.agentName).toBe("Workspace Test Course Agent");

      // 4, 5, 6. Cross-owner read & advance blocked BEFORE model calls
      const callsBeforeCross = fixture.getModelCallCount();
      await expect(
        getWorkspaceRunForOwner(ownerB, runId, { client })
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        advanceWorkspaceRun(ownerB, runId, {
          client,
          orchestrator: fixture.orchestrator,
        })
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(fixture.getModelCallCount()).toBe(callsBeforeCross);

      // 7. Concurrent advance calls cannot corrupt/duplicate steps
      const [adv1, adv2] = await Promise.all([
        advanceWorkspaceRun(ownerA, runId, {
          client,
          orchestrator: fixture.orchestrator,
        }),
        advanceWorkspaceRun(ownerA, runId, {
          client,
          orchestrator: fixture.orchestrator,
        }),
      ]);
      expect([adv1.outcome, adv2.outcome]).toContain("planned");
      expect([adv1.outcome, adv2.outcome]).toContain("lease_conflict");

      // Advance read_knowledge tool step
      const stepRead = await advanceWorkspaceRun(ownerA, runId, {
        client,
        orchestrator: fixture.orchestrator,
      });
      expect(stepRead.outcome).toBe("tool_executed");

      // 9 & 10. Pause & Resume preserve committed progress
      const paused = await pauseWorkspaceRun(ownerA, runId, {
        client,
        orchestrator: fixture.orchestrator,
      });
      expect(paused.status).toBe("paused");
      await expect(
        advanceWorkspaceRun(ownerA, runId, {
          client,
          orchestrator: fixture.orchestrator,
        })
      ).rejects.toMatchObject({ statusCode: 409 });

      const resumed = await resumeWorkspaceRun(ownerA, runId, {
        client,
        orchestrator: fixture.orchestrator,
      });
      // Next decision asks user clarification -> awaiting_input
      expect(resumed.run.status).toBe("awaiting_input");
      expect(resumed.run.pendingQuestion?.question).toContain("interactive tutorials");

      // 12. Submit clarification and finish run
      await expect(
        advanceWorkspaceRun(ownerA, runId, {
          client,
          orchestrator: fixture.orchestrator,
        })
      ).rejects.toMatchObject({ statusCode: 409 });

      const afterInput = await submitWorkspaceRunInput(
        ownerA,
        runId,
        { answer: "Yes, prioritize interactive beginner tutorials." },
        { client, orchestrator: fixture.orchestrator }
      );
      expect(afterInput.status).toBe("running");

      const reportStep = await advanceWorkspaceRun(ownerA, runId, {
        client,
        orchestrator: fixture.orchestrator,
      });
      expect(reportStep.outcome).toBe("tool_executed");

      let finishStep = await advanceWorkspaceRun(ownerA, runId, {
        client,
        orchestrator: fixture.orchestrator,
      });
      for (let guard = 0; guard < 3 && finishStep.run.status === "running"; guard += 1) {
        finishStep = await advanceWorkspaceRun(ownerA, runId, {
          client,
          orchestrator: fixture.orchestrator,
        });
      }
      expect(["completed", "partially_completed"]).toContain(finishStep.run.status);

      // 14. Terminal run cannot advance or resume
      await expect(
        advanceWorkspaceRun(ownerA, runId, {
          client,
          orchestrator: fixture.orchestrator,
        })
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(
        resumeWorkspaceRun(ownerA, runId, {
          client,
          orchestrator: fixture.orchestrator,
        })
      ).rejects.toThrowError(DatabaseError);

      // 15 & 16. Incremental ordered events, verification summary, and safe artifact metadata (no storage_reference)
      const allEvents = await listRunEventsIncrementalForOwner(
        client,
        ownerA,
        runId,
        0
      );
      expect(allEvents.length).toBeGreaterThanOrEqual(4);
      const sequences = allEvents.map((e) => e.sequence);
      expect(sequences).toEqual([...sequences].sort((a, b) => a - b));

      expect(finishStep.run.artifacts.length).toBe(1);
      expect(finishStep.run.artifacts[0].fileName).toContain("course-comparison");
      expect(
        JSON.stringify(finishStep.run.artifacts[0])
      ).not.toContain("storage_reference");
      expect(finishStep.run.verification).not.toBeNull();

      // 8 & 11. Session quota max 3 active runs & stop prevents further resume
      const r1 = await createWorkspaceRun(
        ownerA,
        { agentId: agent.id, objective: "Active run 1" },
        { client, orchestrator: fixture.orchestrator }
      );
      const r2 = await createWorkspaceRun(
        ownerA,
        { agentId: agent.id, objective: "Active run 2" },
        { client, orchestrator: fixture.orchestrator }
      );
      const r3 = await createWorkspaceRun(
        ownerA,
        { agentId: agent.id, objective: "Active run 3" },
        { client, orchestrator: fixture.orchestrator }
      );
      await expect(
        createWorkspaceRun(
          ownerA,
          { agentId: agent.id, objective: "Exceeds maxActiveRunsPerOwner" },
          { client, orchestrator: fixture.orchestrator }
        )
      ).rejects.toMatchObject({ statusCode: 429 });

      const stopped = await stopWorkspaceRun(ownerA, r1.run.id, {
        client,
        orchestrator: fixture.orchestrator,
      });
      expect(stopped.status).toBe("stopped");
      await expect(
        resumeWorkspaceRun(ownerA, r1.run.id, {
          client,
          orchestrator: fixture.orchestrator,
        })
      ).rejects.toMatchObject({ statusCode: 409 });

      await stopWorkspaceRun(ownerA, r2.run.id, {
        client,
        orchestrator: fixture.orchestrator,
      });
      await stopWorkspaceRun(ownerA, r3.run.id, {
        client,
        orchestrator: fixture.orchestrator,
      });

      // 13. Awaiting approval run cannot advance or bypass protected delete_artifact
      const agentWithDelete = await createAgentForOwner(client, ownerA, {
        name: "Approval Test Agent",
        instructions: "Test delete approval gate",
        model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
        enabled_tools: ["read_knowledge", "generate_report", "delete_artifact"],
        output_format: { type: "markdown" },
      });
      createdAgentIds.push(agentWithDelete.id);

      const approvalStorage = new (
        await import("@/lib/artifacts/storage")
      ).PrivateArtifactStorageService(client);
      const tempAppRun = await createWorkspaceRun(
        ownerA,
        { agentId: agentWithDelete.id, objective: "Cleanup test artifact" },
        { client }
      );
      const runArtifact = await approvalStorage.saveArtifact({
        ownerId: ownerA,
        runId: tempAppRun.run.id,
        invocationId: crypto.randomUUID(),
        filename: "draft-cleanup.md",
        fileFormat: "md",
        mimeType: "text/markdown",
        bytes: Buffer.from("# Draft\n"),
      });

      const approvalFixture = createCountingFixtureOrchestrator({
        decisions: [
          {
            type: "call_tool",
            toolName: "delete_artifact",
            arguments: {
              artifactId: runArtifact.id,
              reason: "Cleanup old artifact",
            },
            summary: "Attempt protected artifact deletion",
          },
        ],
      });

      await advanceWorkspaceRun(ownerA, tempAppRun.run.id, {
        client,
        orchestrator: approvalFixture.orchestrator,
      }); // plan
      const appWait = await advanceWorkspaceRun(ownerA, tempAppRun.run.id, {
        client,
        orchestrator: approvalFixture.orchestrator,
      });
      expect(appWait.run.status).toBe("awaiting_approval");
      expect(appWait.run.pendingApproval?.toolId).toBe("delete_artifact");
      await expect(
        advanceWorkspaceRun(ownerA, tempAppRun.run.id, {
          client,
          orchestrator: approvalFixture.orchestrator,
        })
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(
        resumeWorkspaceRun(ownerA, tempAppRun.run.id, {
          client,
          orchestrator: approvalFixture.orchestrator,
        })
      ).rejects.toMatchObject({ statusCode: 409 });
      await stopWorkspaceRun(ownerA, tempAppRun.run.id, {
        client,
        orchestrator: approvalFixture.orchestrator,
      });
    } finally {
      for (const id of createdAgentIds) {
        await deleteAgentForOwner(client, ownerA, id).catch(() => undefined);
      }
    }
  }, 45_000);
});
