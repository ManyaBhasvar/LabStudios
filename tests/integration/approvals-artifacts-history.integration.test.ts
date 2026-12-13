import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ProtectedActionExecutor } from "@/core/approvals/executor";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import {
  listRunApprovalsForOwner,
  resolveRunApprovalForOwner,
} from "@/lib/approvals/approval-api-service";
import { downloadAuthorizedArtifactForOwner } from "@/lib/artifacts/download-service";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import {
  createAgentForOwner,
  deleteAgentForOwner,
  updateAgentForOwner,
} from "@/lib/database/agents";
import { claimApprovedActionForOwner } from "@/lib/database/approvals";
import { DatabaseError } from "@/lib/database/errors";
import { listRunHistoryForOwner } from "@/lib/runs/history-read-model";
import {
  buildWorkspaceRunDetail,
  listRunEventsIncrementalForOwner,
} from "@/lib/runs/run-read-model";
import {
  advanceWorkspaceRun,
  resumeWorkspaceRun,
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

function createDeterministicOrchestrator(decisions: unknown[]) {
  const client = createServerSupabaseClient();
  let decisionIdx = 0;
  let modelCallCount = 0;

  const mockProvider: AIProvider = {
    id: "gemini",
    async generateText(req: AIRequest): Promise<AIResponse<string>> {
      modelCallCount += 1;
      return {
        provider: "gemini",
        modelId: req.modelId ?? "gemini-3.5-flash-lite",
        data: "ok",
        finishReason: "stop",
        usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
        durationMs: 5,
        requestId: req.requestId ?? "cp13-txt",
        attemptCount: 1,
      };
    },
    async generateStructured<TOutput>(
      req: StructuredAIRequest<TOutput>
    ): Promise<AIResponse<TOutput>> {
      modelCallCount += 1;
      let payload: unknown;
      if (req.schemaName === "task_analysis") {
        payload = {
          objective: "Execute deterministic approval and deliverable flow",
          requiredOutcome: "Verified artifacts and safe approval handling",
          relevantContextSummary: "Test fixture context.",
          missingInformation: [],
          applicableTools: ["generate_report", "delete_artifact"],
          expectedDeliverable: "markdown",
          derivedSuccessCriteria: ["Deliver or clean up drafts safely"],
        };
      } else if (req.schemaName === "execution_plan") {
        payload = {
          objective: "Execute deterministic approval and deliverable flow",
          steps: [
            {
              id: "s1",
              title: "Execute artifact step",
              expectedTools: ["generate_report", "delete_artifact"],
            },
          ],
        };
      } else {
        const idx = Math.min(decisionIdx, decisions.length - 1);
        decisionIdx += 1;
        payload = decisions[idx];
      }
      return {
        provider: "gemini",
        modelId: req.modelId ?? "gemini-3.5-flash-lite",
        data: req.schema.parse(payload),
        finishReason: "stop",
        usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60 },
        durationMs: 5,
        requestId: req.requestId ?? `cp13-${modelCallCount}`,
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
  const storage = new PrivateArtifactStorageService(client);
  const toolGateway = createDefaultToolGateway({
    reportGenerator: { storageFactory: () => storage },
    spreadsheetGenerator: { storageFactory: () => storage },
  });

  const orchestrator = new CoreAgentOrchestrator({
    supabaseClient: client,
    aiGateway,
    toolGateway,
    artifactStorage: storage,
    executionMode: "dynamic",
  });

  return { client, storage, orchestrator };
}

describe("Checkpoint 13 Integration — Interactive Approvals, Downloads & Run History", () => {
  const hasSupabase =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    Boolean(
      process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
    );

  it.skipIf(!hasSupabase)(
    "verifies rejection preservation, approved deletion, download blocking, concurrency/replay, XLSX & MD downloads, history snapshots, and interrupted recovery",
    async () => {
      const client = createServerSupabaseClient();
      const storage = new PrivateArtifactStorageService(client);
      const ownerA = crypto.randomUUID();
      const ownerB = crypto.randomUUID();
      const createdAgentIds: string[] = [];
      const createdStoragePaths: string[] = [];

      try {
        // Create Markdown + Delete custom agent for Owner A
        const cleanupAgent = await createAgentForOwner(client, ownerA, {
          name: "Cleanup & Report Integration Agent",
          description: "Generates markdown drafts and handles safe approval deletion.",
          instructions: "Never delete files unless explicitly approved.",
          knowledge_context: {},
          model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
          enabled_tools: ["generate_report", "delete_artifact"],
          enabled_skills: [],
          output_format: { type: "markdown" },
          success_criteria: ["Deliver or clean up disposable drafts safely."],
        });
        createdAgentIds.push(cleanupAgent.id);

        // 1-5: Disposable artifact #1 -> delete_artifact pending -> reject preserves artifact & blocks replay
        const { orchestrator: orchPlan } = createDeterministicOrchestrator([]);
        const runReject = await orchPlan.startRun({
          agentId: cleanupAgent.id,
          ownerId: ownerA,
          userRequest: "Draft disposable note and request cleanup",
        });

        const artKeep = await storage.saveArtifact({
          ownerId: ownerA,
          runId: runReject.id,
          invocationId: crypto.randomUUID(),
          filename: "keep-draft.md",
          fileFormat: "md",
          mimeType: "text/markdown",
          bytes: new TextEncoder().encode("# Retained Draft\nKept intact after rejection.\n"),
        });
        createdStoragePaths.push(artKeep.storage_reference);

        const { orchestrator: orchReject } = createDeterministicOrchestrator([
          {
            type: "call_tool",
            toolName: "generate_report",
            arguments: {
              filename: "final-summary-report.md",
              title: "Final Summary",
              sections: [{ heading: "Overview", content: "Verified deliverable report." }],
            },
            summary: "Generate verified final Markdown report",
          },
          {
            type: "call_tool",
            toolName: "delete_artifact",
            arguments: { artifactId: artKeep.id, reason: "Test rejection path" },
            summary: "Request delete_artifact on keep-draft.md",
          },
          {
            type: "call_tool",
            toolName: "delete_artifact",
            arguments: { artifactId: artKeep.id, reason: "Test rejection path" },
            summary: "Attempt identical delete again",
          },
          {
            type: "finish",
            summary: "Completed run while keeping rejected artifact intact.",
          },
        ]);

        await orchReject.advanceRun(runReject.id, { ownerId: ownerA }); // plan
        await orchReject.advanceRun(runReject.id, { ownerId: ownerA }); // generate_report
        const generatedRunRejArts = await storage.listArtifactsForRun(ownerA, runReject.id);
        createdStoragePaths.push(...generatedRunRejArts.map((a) => a.storage_reference));
        const awaitingRej = await orchReject.advanceRun(runReject.id, { ownerId: ownerA }); // delete_artifact -> awaiting_approval
        expect(awaitingRej.outcome).toBe("awaiting_approval");

        // Cross-owner approval list blocked cleanly
        await expect(
          listRunApprovalsForOwner(ownerB, runReject.id)
        ).rejects.toMatchObject({ statusCode: 404 });

        const ownerApprovals1 = await listRunApprovalsForOwner(ownerA, runReject.id);
        expect(ownerApprovals1).toHaveLength(1);
        expect(ownerApprovals1[0].targetArtifact?.fileName).toBe("keep-draft.md");
        expect(ownerApprovals1[0].status).toBe("pending");

        // Pre-authorization download succeeds with UTF-8 Markdown bytes
        const preDl = await downloadAuthorizedArtifactForOwner(
          client,
          ownerA,
          artKeep.id,
          storage
        );
        expect(preDl.safeFilename).toBe("keep-draft.md");
        expect(new TextDecoder().decode(preDl.bytes)).toContain("Kept intact");

        // Cross-owner download & decision blocked
        await expect(
          downloadAuthorizedArtifactForOwner(client, ownerB, artKeep.id, storage)
        ).rejects.toMatchObject({ statusCode: 404 });
        await expect(
          resolveRunApprovalForOwner({
            ownerId: ownerB,
            runId: runReject.id,
            approvalId: ownerApprovals1[0].id,
            rawPayload: { decision: "approved" },
            deps: { orchestrator: orchReject, artifactStorage: storage },
          })
        ).rejects.toMatchObject({ statusCode: 404 });

        // Reject by Owner A -> preserves artifact, logs approval_rejected, resumes to running
        const rejResult = await resolveRunApprovalForOwner({
          ownerId: ownerA,
          runId: runReject.id,
          approvalId: ownerApprovals1[0].id,
          rawPayload: { decision: "rejected", reason: "Retain for QA inspection" },
          deps: { orchestrator: orchReject, artifactStorage: storage },
        });
        expect(rejResult.approval.status).toBe("rejected");
        expect(rejResult.executionOutcome).toBe("rejected");
        expect(rejResult.shouldContinueRun).toBe(true);

        const postRejectDl = await downloadAuthorizedArtifactForOwner(
          client,
          ownerA,
          artKeep.id,
          storage
        );
        expect(new TextDecoder().decode(postRejectDl.bytes)).toContain("Kept intact");

        // Same rejected decision cannot be altered or executed cleanly
        await expect(
          resolveRunApprovalForOwner({
            ownerId: ownerA,
            runId: runReject.id,
            approvalId: ownerApprovals1[0].id,
            rawPayload: { decision: "approved" },
            deps: { orchestrator: orchReject, artifactStorage: storage },
          })
        ).rejects.toMatchObject({ statusCode: 409 });

        // Advancing blocked duplicate delete doesn't bypass rejection
        const blockedReproposal = await advanceWorkspaceRun(ownerA, runReject.id, {
          orchestrator: orchReject,
        });
        expect(blockedReproposal.run.status).toBe("running");

        // Finish runReject cleanly & verify terminal run cannot resume
        const finishedRej = await advanceWorkspaceRun(ownerA, runReject.id, {
          orchestrator: orchReject,
        });
        expect(finishedRej.run.status).toBe("completed");
        await expect(resumeWorkspaceRun(ownerA, runReject.id)).rejects.toMatchObject({
          statusCode: 409,
        });

        // 6-11: Separate disposable artifact -> explicitly approved -> removed from Storage + metadata deleted + download blocked + concurrent/replay blocked
        const runApprove = await orchPlan.startRun({
          agentId: cleanupAgent.id,
          ownerId: ownerA,
          userRequest: "Create disposable draft and execute approved delete",
        });
        const artDelete = await storage.saveArtifact({
          ownerId: ownerA,
          runId: runApprove.id,
          invocationId: crypto.randomUUID(),
          filename: "disposable-obsolete.md",
          fileFormat: "md",
          mimeType: "text/markdown",
          bytes: new TextEncoder().encode("# Disposable Draft"),
        });
        createdStoragePaths.push(artDelete.storage_reference);

        const { orchestrator: orchApprove } = createDeterministicOrchestrator([
          {
            type: "call_tool",
            toolName: "delete_artifact",
            arguments: { artifactId: artDelete.id, reason: "Confirmed cleanup" },
            summary: "Delete obsolete draft",
          },
        ]);

        await orchApprove.advanceRun(runApprove.id, { ownerId: ownerA }); // plan
        const awaitingDel = await orchApprove.advanceRun(runApprove.id, { ownerId: ownerA });
        expect(awaitingDel.outcome).toBe("awaiting_approval");

        const [appDel] = await listRunApprovalsForOwner(ownerA, runApprove.id);

        // Concurrent submission race: only ONE succeeds, second gets 409 conflict without executing twice
        const race = await Promise.allSettled([
          resolveRunApprovalForOwner({
            ownerId: ownerA,
            runId: runApprove.id,
            approvalId: appDel.id,
            rawPayload: { decision: "approved", reason: "Race test 1" },
            deps: { orchestrator: orchApprove, artifactStorage: storage },
          }),
          resolveRunApprovalForOwner({
            ownerId: ownerA,
            runId: runApprove.id,
            approvalId: appDel.id,
            rawPayload: { decision: "approved", reason: "Race test 2" },
            deps: { orchestrator: orchApprove, artifactStorage: storage },
          }),
        ]);
        const fulfilled = race.filter((r) => r.status === "fulfilled");
        const rejected = race.filter((r) => r.status === "rejected");
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        const approvedOutcome = fulfilled[0].value;
        expect(approvedOutcome.approval.status).toBe("consumed");
        expect(approvedOutcome.approval.executionStatus).toBe("succeeded");

        // Storage object removed, DB status = deleted, download rejected with HTTP 410
        expect(
          await storage.verifyStorageObjectExists(ownerA, artDelete.storage_reference)
        ).toBe(false);
        const detailAfterDel = await buildWorkspaceRunDetail(client, ownerA, runApprove.id);
        const deletedArtDto = detailAfterDel.artifacts.find((a) => a.id === artDelete.id);
        expect(deletedArtDto?.status).toBe("deleted");
        await expect(
          downloadAuthorizedArtifactForOwner(client, ownerA, artDelete.id, storage)
        ).rejects.toMatchObject({ statusCode: 410 });

        // Consumed approval replay blocked cleanly
        await expect(
          resolveRunApprovalForOwner({
            ownerId: ownerA,
            runId: runApprove.id,
            approvalId: appDel.id,
            rawPayload: { decision: "approved" },
            deps: { orchestrator: orchApprove, artifactStorage: storage },
          })
        ).rejects.toMatchObject({ statusCode: 409 });

        // Verify approval telemetry events recorded
        const eventsApp = await listRunEventsIncrementalForOwner(
          client,
          ownerA,
          runApprove.id
        );
        expect(eventsApp.some((e) => e.eventType === "approval_granted")).toBe(true);
        expect(eventsApp.some((e) => e.eventType === "protected_action_completed")).toBe(true);

        // 15-17: Valid 3-sheet XLSX artifact downloads and reopens cleanly with ExcelJS
        const xlsxWb = new ExcelJS.Workbook();
        const s1 = xlsxWb.addWorksheet("Scholarship Shortlist");
        s1.addRow(["Scholarship Name", "Provider", "Eligibility Status"]);
        s1.addRow(["National STEM Fellowship", "Ministry of Education", "eligible"]);
        xlsxWb.addWorksheet("Eligibility Analysis").addRow(["Name", "Rule Check"]);
        xlsxWb.addWorksheet("Sources & Verification").addRow(["URL", "Status"]);
        const xlsxBytes = new Uint8Array(await xlsxWb.xlsx.writeBuffer());

        const artXlsx = await storage.saveArtifact({
          ownerId: ownerA,
          runId: runReject.id,
          invocationId: crypto.randomUUID(),
          filename: "scholarship-discovery-results.xlsx",
          fileFormat: "xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          bytes: xlsxBytes,
        });
        createdStoragePaths.push(artXlsx.storage_reference);

        const dlXlsx = await downloadAuthorizedArtifactForOwner(
          client,
          ownerA,
          artXlsx.id,
          storage
        );
        expect(dlXlsx.safeFilename).toBe("scholarship-discovery-results.xlsx");
        expect(dlXlsx.contentType).toBe(
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        const reopened = new ExcelJS.Workbook();
        await reopened.xlsx.load(Buffer.from(dlXlsx.bytes) as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
        expect(reopened.worksheets.map((w) => w.name)).toEqual([
          "Scholarship Shortlist",
          "Eligibility Analysis",
          "Sources & Verification",
        ]);
        expect(reopened.getWorksheet("Scholarship Shortlist")?.getRow(2).values).toContain(
          "National STEM Fellowship"
        );

        // 18-19: Mutate agent name/format after run creation -> History & Run detail preserve original snapshot!
        await updateAgentForOwner(client, ownerA, cleanupAgent.id, {
          name: "Mutated Post-Run Name",
          output_format: { type: "spreadsheet" },
        });
        const histA = await listRunHistoryForOwner(client, ownerA);
        expect(histA.totalOwnerRuns).toBeGreaterThanOrEqual(2);
        const histRunReject = histA.items.find((h) => h.id === runReject.id)!;
        expect(histRunReject.agentName).toBe("Cleanup & Report Integration Agent");
        expect(histRunReject.outputFormat).toBe("markdown");
        expect(histRunReject.availableArtifactCount).toBe(3);

        const histB = await listRunHistoryForOwner(client, ownerB);
        expect(histB.totalOwnerRuns).toBe(0);

        // Interrupted protected-operation reconciliation check
        const artInterrupted = await storage.saveArtifact({
          ownerId: ownerA,
          runId: runApprove.id,
          invocationId: crypto.randomUUID(),
          filename: "interrupted-crash.md",
          fileFormat: "md",
          mimeType: "text/markdown",
          bytes: new TextEncoder().encode("# Crashed deletion test"),
        });
        createdStoragePaths.push(artInterrupted.storage_reference);
        const { orchestrator: orchCrash } = createDeterministicOrchestrator([
          {
            type: "call_tool",
            toolName: "delete_artifact",
            arguments: { artifactId: artInterrupted.id, reason: "Crash recovery test" },
            summary: "Delete crashed artifact",
          },
        ]);
        await orchCrash.advanceRun(runApprove.id, { ownerId: ownerA });
        const approvalsAfterCrashReq = await orchCrash.listRunApprovals(ownerA, runApprove.id);
        const appCrash = approvalsAfterCrashReq.find(
          (a) => a.target_resource === artInterrupted.id
        )!;
        await orchCrash.resolveApproval({
          ownerId: ownerA,
          approvalId: appCrash.id,
          decision: "approved",
          expectedActionHash: appCrash.action_hash,
          executeImmediately: false,
        });
        const claimCrash = await claimApprovedActionForOwner(client, {
          approvalId: appCrash.id,
          ownerId: ownerA,
          expectedActionHash: appCrash.action_hash,
          expectedTarget: artInterrupted.id,
          operationKey: `approval-exec-${appCrash.id}`,
        });
        // Simulate storage removal succeeded just before process crash
        await client.storage
          .from(PRIVATE_ARTIFACTS_BUCKET)
          .remove([artInterrupted.storage_reference]);

        const execReconcile = new ProtectedActionExecutor();
        const recOutcome = await execReconcile.reconcileInterruptedApprovalOperation({
          client,
          artifactStorage: storage,
          ownerId: ownerA,
          approval: claimCrash.approval,
          journalOp: claimCrash.operation,
        });
        expect(recOutcome.reconciledStatus).toBe("succeeded");
        await expect(
          downloadAuthorizedArtifactForOwner(client, ownerA, artInterrupted.id, storage)
        ).rejects.toBeInstanceOf(DatabaseError);
      } finally {
        if (createdStoragePaths.length > 0) {
          await client.storage
            .from(PRIVATE_ARTIFACTS_BUCKET)
            .remove(Array.from(new Set(createdStoragePaths)))
            .catch(() => {});
        }
        await client.from("resource_usage_windows").delete().eq("scope_key", ownerA);
        for (const agentId of createdAgentIds) {
          await deleteAgentForOwner(client, ownerA, agentId).catch(() => {});
        }
      }
    },
    120_000
  );
});
