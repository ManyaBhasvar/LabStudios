import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import {
  createAgentForOwner,
  deleteAgentForOwner,
  updateAgentForOwner,
} from "@/lib/database/agents";
import { listCheckpointsForOwner } from "@/lib/database/checkpoints";
import { listEvidenceForOwner } from "@/lib/database/evidence";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import {
  acquireRunLeaseForOwner,
  commitRunAdvanceForOwner,
  releaseRunLeaseForOwner,
} from "@/lib/database/runs";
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

function createFixtureAIGateway(decisions: unknown[]): AIGateway {
  let decisionIndex = 0;

  const mockProvider: AIProvider = {
    id: "gemini",
    async generateText(request: AIRequest): Promise<AIResponse<string>> {
      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: "ok",
        finishReason: "stop",
        usage: { inputTokens: 15, outputTokens: 5, totalTokens: 20 },
        durationMs: 10,
        requestId: request.requestId ?? "fixture-text",
        attemptCount: 1,
      };
    },
    async generateStructured<TOutput>(
      request: StructuredAIRequest<TOutput>
    ): Promise<AIResponse<TOutput>> {
      let payload: unknown;

      if (request.schemaName === "task_analysis") {
        payload = {
          objective: "Find verified beginner JavaScript courses and build a workbook",
          requiredOutcome: "Downloaded Excel spreadsheet comparing verified courses",
          relevantContextSummary: "User prefers free beginner-friendly courses.",
          missingInformation: [],
          applicableTools: [
            "read_knowledge",
            "web_search",
            "read_webpage",
            "generate_spreadsheet",
          ],
          expectedDeliverable: "spreadsheet",
          derivedSuccessCriteria: [
            "Verify course sources and generate a spreadsheet workbook.",
          ],
        };
      } else if (request.schemaName === "execution_plan") {
        payload = {
          objective: "Find verified beginner JavaScript courses and build a workbook",
          steps: [
            {
              id: "step_1",
              title: "Read user learning preferences",
              expectedTools: ["read_knowledge"],
            },
            {
              id: "step_2",
              title: "Search live course listings",
              expectedTools: ["web_search"],
            },
            {
              id: "step_3",
              title: "Extract source details",
              expectedTools: ["read_webpage"],
            },
            {
              id: "step_4",
              title: "Generate Excel comparison workbook",
              expectedTools: ["generate_spreadsheet"],
            },
          ],
        };
      } else {
        payload = decisions[Math.min(decisionIndex, decisions.length - 1)];
        decisionIndex += 1;
      }

      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: request.schema.parse(payload),
        finishReason: "stop",
        usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
        durationMs: 18,
        requestId: request.requestId ?? "fixture-structured",
        attemptCount: 1,
      };
    },
    async listModels(): Promise<AIModelDescriptor[]> {
      return [];
    },
  };

  return new AIGateway({
    providerRegistry: new ProviderRegistry().register(mockProvider),
    modelRegistry: new ModelRegistry({
      GEMINI_API_KEY: "fixture-gemini-key",
      GEMINI_MODEL_ID: "gemini-3.5-flash-lite",
    }),
  });
}

describe("CoreAgentOrchestrator Supabase integration", () => {
  it(
    "executes lease-protected orchestrator lifecycle with real PostgreSQL, private Storage, and ExcelJS",
    async () => {
      const client = createServerSupabaseClient();
      const storage = new PrivateArtifactStorageService(client);
      const ownerA = crypto.randomUUID();
      const ownerB = crypto.randomUUID();
      const createdAgentIds: string[] = [];
      const createdStoragePaths: string[] = [];

      const fixtureToolGateway = createDefaultToolGateway({
        webSearch: {
          env: { TAVILY_API_KEY: "tvly-fixture-key" },
          fetchFn: async () =>
            new Response(
              JSON.stringify({
                query: "free beginner JavaScript course",
                results: [
                  {
                    title: "MDN Learn JavaScript",
                    url: "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting",
                    content: "Structured beginner JavaScript modules from MDN.",
                    score: 0.95,
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            ),
        },
        webpageReader: {
          env: { TAVILY_API_KEY: "tvly-fixture-key" },
          fetchFn: async () =>
            new Response(
              JSON.stringify({
                results: [
                  {
                    url: "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting",
                    raw_content:
                      "MDN Learn JavaScript provides first steps and building blocks for beginners, completely free and open access.",
                  },
                ],
                failed_results: [],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            ),
        },
        spreadsheetGenerator: { storageFactory: () => storage },
        reportGenerator: { storageFactory: () => storage },
      });

      const agent = await createAgentForOwner(client, ownerA, {
        name: "Course Research Assistant",
        description: "Finds beginner courses and outputs comparison spreadsheets.",
        instructions:
          "Consult knowledge_context first, search and extract sources, then generate an Excel comparison workbook.",
        knowledge_context: {
          budget: "free",
          level: "beginner",
        },
        model_config: {
          provider: "gemini",
          modelId: "gemini-3.5-flash-lite",
        },
        enabled_tools: [
          "read_knowledge",
          "web_search",
          "read_webpage",
          "generate_spreadsheet",
        ],
        output_format: { type: "spreadsheet" },
        success_criteria: [
          "Deliver a verified comparison workbook as an XLSX artifact.",
        ],
      });
      createdAgentIds.push(agent.id);

      try {
        const orchestrator = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createFixtureAIGateway([
            {
              type: "call_tool",
              toolName: "read_knowledge",
              arguments: { section: "all" },
              summary: "Load saved learner requirements",
            },
            {
              type: "call_tool",
              toolName: "web_search",
              arguments: {
                query: "free beginner JavaScript course MDN",
                maxResults: 3,
              },
              summary: "Search for beginner JavaScript courses",
            },
            {
              type: "call_tool",
              toolName: "read_webpage",
              arguments: {
                url: "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting",
              },
              summary: "Extract verified course details from MDN",
            },
            // Premature finish before generating required spreadsheet -> rejected!
            {
              type: "finish",
              summary: "I finished reading the page.",
            },
            {
              type: "call_tool",
              toolName: "generate_spreadsheet",
              arguments: {
                filename: "js-courses.xlsx",
                sheets: [
                  {
                    name: "Courses",
                    columns: ["Course", "Cost", "Level", "Source URL"],
                    rows: [
                      [
                        "MDN Learn JavaScript",
                        "Free",
                        "Beginner",
                        "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting",
                      ],
                    ],
                  },
                ],
              },
              summary: "Create the comparison spreadsheet workbook",
            },
            {
              type: "finish",
              summary: "Course comparison workbook generated and verified.",
            },
          ]),
          toolGateway: fixtureToolGateway,
          artifactStorage: storage,
        });

        const run = await orchestrator.startRun({
          ownerId: ownerA,
          agentId: agent.id,
          userRequest: "Find one free beginner JavaScript course and save an Excel comparison.",
        });

        // Verify immutable snapshot preservation when agent is edited after startRun
        const updatedAgent = await updateAgentForOwner(client, ownerA, agent.id, {
          name: "Edited Course Research Assistant",
          enabled_tools: ["read_knowledge"],
        });
        expect(updatedAgent.name).toBe("Edited Course Research Assistant");

        const reloadedRun = await orchestrator.getRun(run.id, ownerA);
        expect(reloadedRun.agent_definition_snapshot.name).toBe(
          "Course Research Assistant"
        );

        // Verify owner isolation on getRun
        await expect(orchestrator.getRun(run.id, ownerB)).rejects.toThrow();

        // Verify PostgreSQL lease concurrency & stale lease rejection
        const leaseToken = crypto.randomUUID();
        const acq = await acquireRunLeaseForOwner(
          client,
          ownerA,
          run.id,
          leaseToken,
          60
        );
        expect(acq.acquired).toBe(true);

        const competingAdvance = await orchestrator.advanceRun(run.id, {
          ownerId: ownerA,
        });
        expect(competingAdvance.outcome).toBe("lease_conflict");

        await expect(
          commitRunAdvanceForOwner(client, {
            runId: run.id,
            ownerId: ownerA,
            leaseToken: crypto.randomUUID(),
            nextStatus: "running",
            nextStage: "executing",
          })
        ).rejects.toMatchObject({ code: "CONFLICT" });

        expect(
          await releaseRunLeaseForOwner(client, ownerA, run.id, leaseToken)
        ).toBe(true);

        // Advance step-by-step through planning, tools, premature finish rejection, spreadsheet generation, and completion
        const outcomes: string[] = [];
        let latestStatus = reloadedRun.status;
        for (let i = 0; i < 8; i += 1) {
          const stepRes = await orchestrator.advanceRun(run.id, { ownerId: ownerA });
          outcomes.push(stepRes.outcome);
          latestStatus = stepRes.run.status;
          if (stepRes.outcome === "completed") {
            break;
          }
        }

        expect(outcomes).toEqual([
          "planned",
          "tool_executed",
          "tool_executed",
          "tool_executed",
          "completion_rejected",
          "tool_executed",
          "completed",
        ]);
        expect(latestStatus).toBe("completed");

        // Verify persisted tables
        const [steps, events, checkpoints, evidenceRows, artifacts] =
          await Promise.all([
            listRunStepsForOwner(client, ownerA, run.id),
            listRunEventsForOwner(client, ownerA, run.id),
            listCheckpointsForOwner(client, ownerA, run.id),
            listEvidenceForOwner(client, ownerA, run.id),
            storage.listArtifactsForRun(ownerA, run.id),
          ]);

        expect(steps.map((s) => s.action_name)).toEqual([
          "read_knowledge",
          "web_search",
          "read_webpage",
          "generate_spreadsheet",
        ]);
        expect(steps.every((s) => s.status === "completed")).toBe(true);
        expect(events.map((e) => e.event_sequence)).toEqual(
          events.map((_, idx) => idx + 1)
        );
        expect(events.some((e) => e.event_type === "harness_compiled")).toBe(true);
        expect(events.some((e) => e.event_type === "harness_reconfigured")).toBe(true);
        expect(events.some((e) => e.event_type === "toolset_changed")).toBe(true);
        expect(events.some((e) => e.event_type === "plan_created")).toBe(true);
        expect(events.some((e) => e.event_type === "completion_rejected")).toBe(
          true
        );
        expect(events.some((e) => e.event_type === "run_completed")).toBe(true);
        const completedRunRecord = await orchestrator.getRun(run.id, ownerA);
        expect(completedRunRecord.harness_config_version).toBeGreaterThanOrEqual(3);
        expect(checkpoints.length).toBeGreaterThanOrEqual(6);
        expect(checkpoints.at(-1)?.execution_state).toBe("completed");
        expect(evidenceRows).toHaveLength(2);
        const searchEvidence = evidenceRows.find(
          (row) => row.source_reference.tool === "web_search"
        );
        const extractEvidence = evidenceRows.find(
          (row) => row.source_reference.tool === "read_webpage"
        );
        expect(searchEvidence).toBeDefined();
        expect(searchEvidence!.source_reference.isDiscoveryOnly).toBe(true);
        expect(searchEvidence!.verification_status).toBe("unverified");
        expect(extractEvidence).toBeDefined();
        expect(extractEvidence!.source_reference.isDiscoveryOnly).toBe(false);
        expect(extractEvidence!.source_url).toBe(
          "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting"
        );
        expect(artifacts).toHaveLength(1);
        createdStoragePaths.push(artifacts[0].storage_reference);

        // Reopen downloaded XLSX workbook with ExcelJS and verify real contents
        const downloaded = await storage.downloadArtifact(ownerA, artifacts[0].id);
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(downloaded.bytes as unknown as ArrayBuffer);
        const sheet = workbook.getWorksheet("Courses");
        expect(sheet).toBeDefined();
        expect(sheet!.getRow(1).values).toEqual([
          undefined,
          "Course",
          "Cost",
          "Level",
          "Source URL",
        ]);
        expect(sheet!.getRow(2).values).toEqual([
          undefined,
          "MDN Learn JavaScript",
          "Free",
          "Beginner",
          "https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Scripting",
        ]);

        // Second run: ask_user -> submitUserInput -> requestStop
        const interactiveOrchestrator = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createFixtureAIGateway([
            {
              type: "ask_user",
              question: "Do you prefer video lectures or written tutorials?",
            },
          ]),
          toolGateway: fixtureToolGateway,
          artifactStorage: storage,
        });

        const interactiveRun = await interactiveOrchestrator.startRun({
          ownerId: ownerA,
          agentId: agent.id,
          userRequest: "Recommend a learning format.",
        });
        await interactiveOrchestrator.advanceRun(interactiveRun.id, {
          ownerId: ownerA,
        }); // plan
        const asked = await interactiveOrchestrator.advanceRun(interactiveRun.id, {
          ownerId: ownerA,
        });
        expect(asked.outcome).toBe("awaiting_input");
        expect(asked.run.status).toBe("awaiting_input");

        const resumed = await interactiveOrchestrator.submitUserInput(
          interactiveRun.id,
          ownerA,
          "Written tutorials please."
        );
        expect(resumed.status).toBe("running");

        const stopped = await interactiveOrchestrator.requestStop(
          interactiveRun.id,
          ownerA
        );
        expect(stopped.status).toBe("stopped");
      } finally {
        if (createdStoragePaths.length > 0) {
          await client.storage
            .from(PRIVATE_ARTIFACTS_BUCKET)
            .remove(createdStoragePaths);
        }
        for (const agentId of createdAgentIds) {
          await deleteAgentForOwner(client, ownerA, agentId);
        }
      }
    },
    60_000
  );
});
