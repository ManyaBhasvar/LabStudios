import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import { ResourceGovernor } from "@/core/resources/governor";
import { buildPrivateArtifactStoragePath } from "@/lib/artifacts/security";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import { createAgentForOwner, deleteAgentForOwner } from "@/lib/database/agents";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import {
  acquireRunLeaseForOwner,
  commitRunAdvanceForOwner,
  releaseRunLeaseForOwner,
} from "@/lib/database/runs";
import { reserveOperationResourcesRpc } from "@/lib/database/usage";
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

function createScriptedRecoveryGateway(decisions: unknown[]): AIGateway {
  let idx = 0;

  const mockProvider: AIProvider = {
    id: "gemini",
    async generateText(request: AIRequest): Promise<AIResponse<string>> {
      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: "ok",
        finishReason: "stop",
        usage: { inputTokens: 15, outputTokens: 5, totalTokens: 20 },
        durationMs: 12,
        requestId: request.requestId ?? "rec-text",
        attemptCount: 1,
      };
    },
    async generateStructured<TOutput>(
      request: StructuredAIRequest<TOutput>
    ): Promise<AIResponse<TOutput>> {
      let payload: unknown;

      if (request.schemaName === "task_analysis") {
        payload = {
          objective: "Research verified coding courses and output an XLSX comparison",
          requiredOutcome: "Downloadable XLSX workbook of verified coding courses",
          relevantContextSummary: "User prefers beginner TypeScript materials.",
          missingInformation: [],
          applicableTools: ["read_knowledge", "web_search", "generate_spreadsheet"],
          expectedDeliverable: "spreadsheet",
          derivedSuccessCriteria: ["Generate a verified spreadsheet deliverable."],
        };
      } else if (request.schemaName === "execution_plan") {
        payload = {
          objective: "Research verified coding courses and output an XLSX comparison",
          steps: [
            { id: "step_1", title: "Consult saved knowledge", expectedTools: ["read_knowledge"] },
            { id: "step_2", title: "Search live sources", expectedTools: ["web_search"] },
            { id: "step_3", title: "Generate Excel workbook", expectedTools: ["generate_spreadsheet"] },
          ],
        };
      } else {
        payload = decisions[Math.min(idx, decisions.length - 1)];
        idx += 1;
      }

      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: request.schema.parse(payload),
        finishReason: "stop",
        usage: { inputTokens: 110, outputTokens: 40, totalTokens: 150 },
        durationMs: 15,
        requestId: request.requestId ?? "rec-structured",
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

describe("Checkpoint 07 Recovery & Resource Governance Supabase Integration", () => {
  it(
    "recovers interrupted runs from persistent checkpoints without duplicate steps, reconciles Scenario C/D artifacts, recovers expired leases, enforces concurrent window quotas, preserves pause/resume counters, and enforces ownership/approval blocks",
    async () => {
      const client = createServerSupabaseClient();
      const storage = new PrivateArtifactStorageService(client);
      const ownerA = crypto.randomUUID();
      const ownerB = crypto.randomUUID();
      const createdAgentIds: string[] = [];
      const createdStoragePaths: string[] = [];

      let searchCallCount = 0;
      const toolGateway = createDefaultToolGateway({
        webSearch: {
          env: { TAVILY_API_KEY: "tvly-fixture-key" },
          fetchFn: async () => {
            searchCallCount += 1;
            return new Response(
              JSON.stringify({
                query: "beginner typescript course",
                results: [
                  {
                    title: "TypeScript Handbook",
                    url: "https://www.typescriptlang.org/docs/handbook/intro.html",
                    content: "Official beginner TypeScript documentation.",
                    score: 0.96,
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          },
        },
        spreadsheetGenerator: { storageFactory: () => storage },
        webpageReader: { env: { TAVILY_API_KEY: "tvly-fixture-key" }, fetchFn: async () => new Response(JSON.stringify({
          results: [{ url: "https://www.typescriptlang.org/docs/handbook/intro.html", raw_content: "TypeScript Handbook is beginner documentation." }],
        }), { status: 200 }) },
        reportGenerator: { storageFactory: () => storage },
      });

      const decisions = [
        {
          type: "call_tool",
          toolName: "read_knowledge",
          arguments: { section: "all" },
          summary: "Read saved user preferences.",
        },
        {
          type: "call_tool",
          toolName: "web_search",
          arguments: { query: "beginner typescript course", maxResults: 3 },
          summary: "Search live beginner TypeScript courses.",
        },
        {
          type: "call_tool",
          toolName: "read_webpage",
          arguments: { url: "https://www.typescriptlang.org/docs/handbook/intro.html" },
          summary: "Retrieve the source backing the workbook record after recovery.",
        },
        {
          type: "call_tool",
          toolName: "generate_spreadsheet",
          arguments: {
            filename: "ts-courses.xlsx",
            sheets: [
              {
                name: "Courses",
                columns: ["Title", "URL", "Level"],
                rows: [
                  [
                    "TypeScript Handbook",
                    "https://www.typescriptlang.org/docs/handbook/intro.html",
                    "Beginner",
                  ],
                ],
              },
            ],
          },
          summary: "Build Excel comparison spreadsheet.",
        },
        {
          type: "finish",
          summary: "Completed course research and generated spreadsheet.",
        },
      ];

      try {
        // Isolate global window limit high enough for other tests, and explicitly test tight window reservation separately
        const permissiveGovernor = new ResourceGovernor({
          sessionLimits: {
            maxActiveRunsPerOwner: 3,
            maxRunsPerHour: 20,
            maxModelAttemptsPerMinute: 120,
            maxSearchRequestsPerMinute: 40,
            maxWebpageReadsPerMinute: 40,
          },
          globalLimits: {
            enforceWindows: false,
            maxModelAttemptsPerMinute: 500,
            maxSearchRequestsPerMinute: 300,
            maxWebpageReadsPerMinute: 300,
          },
        });

        const agent = await createAgentForOwner(client, ownerA, {
          name: "Recovery Test Agent",
          description: "Validates real PostgreSQL checkpoint restoration.",
          instructions: "Consult knowledge, search sources, and produce spreadsheet.",
          knowledge_context: { level: "beginner", language: "TypeScript" },
          model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
          enabled_tools: [
            "read_knowledge",
            "web_search",
            "read_webpage",
            "generate_spreadsheet",
            "generate_report",
            "delete_artifact",
          ],
          output_format: { type: "spreadsheet" },
          success_criteria: ["Generate valid XLSX spreadsheet."],
        });
        createdAgentIds.push(agent.id);

        // 1. Fresh orchestrator starts & advances plan + 2 steps (read_knowledge + web_search)
        const orch1 = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createScriptedRecoveryGateway(decisions),
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGovernor,
        });

        const startedRun = await orch1.startRun({
          agentId: agent.id,
          ownerId: ownerA,
          userRequest: "Find beginner TypeScript resources and create an XLSX spreadsheet.",
        });

        // Cross-owner access rejected
        await expect(orch1.getRun(startedRun.id, ownerB)).rejects.toThrow(/not found/i);
        await expect(
          orch1.resumeRun(startedRun.id, { ownerId: ownerB })
        ).rejects.toThrow(/not found/i);

        // Plan, step 1 (read_knowledge), step 2 (web_search)
        await orch1.advanceRun(startedRun.id, { ownerId: ownerA });
        await orch1.advanceRun(startedRun.id, { ownerId: ownerA });
        await orch1.advanceRun(startedRun.id, { ownerId: ownerA });
        expect(searchCallCount).toBe(1);

        // Pause explicitly and capture counters before simulated interruption
        const pausedRun = await orch1.requestPause(startedRun.id, ownerA);
        expect(pausedRun.status).toBe("paused");
        const tokensBeforePause = pausedRun.total_tokens;
        const stepsBeforePause = pausedRun.total_steps;

        // 2. Simulate expired lease + Scenario D (storage upload succeeded before metadata row was inserted)
        const staleToken = crypto.randomUUID();
        const expiredLeaseRes = await acquireRunLeaseForOwner(
          client,
          ownerA,
          startedRun.id,
          staleToken,
          60
        );
        expect(expiredLeaseRes.acquired).toBe(true);

        // Backdate lease expiration directly via service client to simulate crashed serverless worker holding an expired lease
        const pastIso = new Date(Date.now() - 60_000).toISOString();
        await client
          .from("runs")
          .update({ execution_lease_expires_at: pastIso })
          .eq("id", startedRun.id);

        // Confirm stale lease commit fails cleanly (CONFLICT)
        await expect(
          commitRunAdvanceForOwner(client, {
            runId: startedRun.id,
            ownerId: ownerA,
            leaseToken: staleToken,
            nextStatus: "running",
            nextStage: "executing",
            events: [],
          })
        ).rejects.toThrow(/lease/i);

        // Create an interrupted generate_report operation journal record + upload storage file WITHOUT artifacts row (Scenario D)
        const invocationIdD = crypto.randomUUID();
        const storagePathD = buildPrivateArtifactStoragePath(
          ownerA,
          startedRun.id,
          invocationIdD,
          "crash-report.md"
        );
        createdStoragePaths.push(storagePathD);
        await client.storage
          .from(PRIVATE_ARTIFACTS_BUCKET)
          .upload(storagePathD, new TextEncoder().encode("# Crashed Before Metadata Insert\n"), {
            contentType: "text/markdown",
            upsert: false,
          });

        // Temporarily acquire fresh lease just to insert a realistic interrupted operation_journal row, then expire it again
        const helperLease = crypto.randomUUID();
        const acq2 = await acquireRunLeaseForOwner(
          client,
          ownerA,
          startedRun.id,
          helperLease,
          60
        );
        expect(acq2.acquired).toBe(true);
        expect(acq2.recoveredExpiredLease).toBe(true);

        await reserveOperationResourcesRpc(client, {
          runId: startedRun.id,
          ownerId: ownerA,
          leaseToken: helperLease,
          stepSequence: stepsBeforePause + 1,
          operationKey: `interrupted_report_${invocationIdD}`,
          operationType: "tool_execution",
          toolName: "generate_report",
          actionFingerprint: "fp_interrupted_report",
          idempotencyKey: invocationIdD,
          metadata: { filename: "crash-report.md", fileFormat: "md", mimeType: "text/markdown" },
          reserveModelAttempts: 0,
          reserveToolAttempts: 1,
          reserveSearches: 0,
          reserveWebpageReads: 0,
          sessionModelLimit: 100,
          sessionSearchLimit: 100,
          sessionWebpageLimit: 100,
          globalModelLimit: 500,
          globalSearchLimit: 500,
          globalWebpageLimit: 500,
          enforceWindows: false,
        });
        // Backdate helperLease to simulate second crash while holding active lease so orch2.resumeRun recovers it
        await client
          .from("runs")
          .update({ execution_lease_expires_at: pastIso })
          .eq("id", startedRun.id);

        // 3. Brand new CoreAgentOrchestrator instance resumes (zero shared process memory)
        const orch2 = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createScriptedRecoveryGateway(decisions.slice(2)),
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGovernor,
        });

        let current = await orch2.resumeRun(startedRun.id, { ownerId: ownerA });
        let guard = 0;
        while (
          !["completed", "partially_completed", "failed", "stopped"].includes(
            current.run.status
          ) &&
          guard < 6
        ) {
          guard += 1;
          current = await orch2.advanceRun(startedRun.id, { ownerId: ownerA });
        }

        expect(current.run.status).toBe("completed");
        expect(searchCallCount).toBe(1); // Never re-executed already-committed search
        expect(current.run.total_tokens).toBeGreaterThanOrEqual(tokensBeforePause);
        expect(current.run.total_steps).toBeGreaterThan(stepsBeforePause);

        const [steps, events, artifacts] = await Promise.all([
          listRunStepsForOwner(client, ownerA, startedRun.id),
          listRunEventsForOwner(client, ownerA, startedRun.id),
          storage.listArtifactsForRun(ownerA, startedRun.id),
        ]);

        // Scenario D repaired report + XLSX artifact generated cleanly without duplicates
        expect(artifacts.some((a) => a.file_name === "crash-report.md")).toBe(true);
        const xlsxArtifact = artifacts.find((a) => a.file_name === "ts-courses.xlsx");
        expect(xlsxArtifact).toBeDefined();
        createdStoragePaths.push(...artifacts.map((a) => a.storage_reference));

        // Verify downloaded XLSX integrity
        const downloaded = await storage.downloadArtifact(
          ownerA,
          xlsxArtifact!.id
        );
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(
          downloaded.bytes.buffer.slice(
            downloaded.bytes.byteOffset,
            downloaded.bytes.byteOffset + downloaded.bytes.byteLength
          ) as ArrayBuffer
        );
        expect(wb.getWorksheet("Courses")).toBeDefined();

        // Recovery & lease events emitted genuinely
        expect(events.some((e) => e.event_type === "run_resumed")).toBe(true);
        expect(events.some((e) => e.event_type === "expired_lease_recovered")).toBe(true);
        expect(events.some((e) => e.event_type === "recovery_started")).toBe(true);
        expect(events.some((e) => e.event_type === "existing_artifact_reused")).toBe(true);
        expect(events.some((e) => e.event_type === "recovery_completed")).toBe(true);
        expect(steps.filter((s) => s.action_name === "web_search")).toHaveLength(1);

        // Destructive delete_artifact approval gate cannot be bypassed on the run's own disposable artifact
        const approvalCheckRun = await orch2.startRun({
          agentId: agent.id,
          ownerId: ownerA,
          userRequest: "Create report then request deletion",
        });
        const disposable = await storage.saveArtifact({
          ownerId: ownerA,
          runId: approvalCheckRun.id,
          invocationId: crypto.randomUUID(),
          filename: "disposable.md",
          fileFormat: "md",
          mimeType: "text/markdown",
          bytes: new TextEncoder().encode("# Disposable\nTest approval gate."),
        });
        createdStoragePaths.push(disposable.storage_reference);

        const deleteGateway = createScriptedRecoveryGateway([
          {
            type: "call_tool",
            toolName: "delete_artifact",
            arguments: { artifactId: disposable.id, reason: "Cleanup" },
            summary: "Attempt destructive deletion",
          },
        ]);
        const approvalOrch = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: deleteGateway,
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGovernor,
        });
        await approvalOrch.advanceRun(approvalCheckRun.id, { ownerId: ownerA });
        const afterDeleteAttempt = await approvalOrch.advanceRun(approvalCheckRun.id, {
          ownerId: ownerA,
        });
        expect(afterDeleteAttempt.run.status).toBe("awaiting_approval");
        await expect(
          approvalOrch.resumeRun(approvalCheckRun.id, { ownerId: ownerA })
        ).rejects.toThrow(/approval/i);
        // Artifact still intact in storage & DB while awaiting explicit decision
        const stillThere = await storage.downloadArtifact(ownerA, disposable.id);
        expect(stillThere.bytes.byteLength).toBeGreaterThan(0);
        await approvalOrch.requestStop(approvalCheckRun.id, ownerA);

        // Terminal completed run cannot be resumed
        await expect(
          orch2.resumeRun(startedRun.id, { ownerId: ownerA })
        ).rejects.toThrow(/terminal/i);

        // 4. Test concurrent window reservation limits against real PostgreSQL atomic RPC
        const quotaAgent = await createAgentForOwner(client, ownerA, {
          name: "Concurrent Quota Agent",
          description: "Tests concurrent reservation atomicity.",
          instructions: "Check knowledge.",
          knowledge_context: { ok: true },
          model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
          enabled_tools: ["read_knowledge"],
          output_format: { type: "markdown" },
          success_criteria: ["Done"],
        });
        createdAgentIds.push(quotaAgent.id);

        const qRun = await orch2.startRun({
          agentId: quotaAgent.id,
          ownerId: ownerA,
          userRequest: "Simple check",
        });
        const qLease = crypto.randomUUID();
        await acquireRunLeaseForOwner(client, ownerA, qRun.id, qLease, 60);

        const tightResults = await Promise.all(
          [1, 2, 3, 4].map((n) =>
            reserveOperationResourcesRpc(client, {
              runId: qRun.id,
              ownerId: ownerA,
              leaseToken: qLease,
              stepSequence: n,
              operationKey: `concurrent_op_${n}`,
              operationType: "model_decision",
              reserveModelAttempts: 1,
              reserveToolAttempts: 0,
              reserveSearches: 0,
              reserveWebpageReads: 0,
              sessionModelLimit: 2,
              sessionSearchLimit: 10,
              sessionWebpageLimit: 10,
              globalModelLimit: 500,
              globalSearchLimit: 500,
              globalWebpageLimit: 500,
              enforceWindows: true,
            })
          )
        );
        const grantedCount = tightResults.filter((r) => r.reserved).length;
        const rejectedCount = tightResults.filter((r) => !r.reserved).length;
        expect(grantedCount).toBe(2);
        expect(rejectedCount).toBe(2);

        await releaseRunLeaseForOwner(client, ownerA, qRun.id, qLease);
      } finally {
        if (createdStoragePaths.length > 0) {
          await client.storage
            .from(PRIVATE_ARTIFACTS_BUCKET)
            .remove(Array.from(new Set(createdStoragePaths)))
            .catch(() => {});
        }
        await client
          .from("resource_usage_windows")
          .delete()
          .eq("scope_key", ownerA);
        for (const agentId of createdAgentIds) {
          await deleteAgentForOwner(client, ownerA, agentId).catch(() => {});
        }
      }
    },
    60_000
  );
});
