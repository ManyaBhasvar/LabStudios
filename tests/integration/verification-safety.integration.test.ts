import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import { parseAgentDefinitionFromRecord } from "@/core/harness/schemas";
import { ProtectedActionExecutor } from "@/core/approvals/executor";
import { ResourceGovernor } from "@/core/resources/governor";
import { VerificationEngine } from "@/core/verification/engine";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import { createAgentForOwner, deleteAgentForOwner } from "@/lib/database/agents";
import { listEvidenceForOwner } from "@/lib/database/evidence";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import { claimApprovedActionForOwner } from "@/lib/database/approvals";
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

function createFixtureGateway(decisions: unknown[]): AIGateway {
  let idx = 0;
  const provider: AIProvider = {
    id: "gemini",
    async generateText(req: AIRequest): Promise<AIResponse<string>> {
      return {
        provider: "gemini",
        modelId: req.modelId ?? "gemini-3.5-flash-lite",
        data: "ok",
        finishReason: "stop",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        durationMs: 10,
        requestId: req.requestId ?? "vs-text",
        attemptCount: 1,
      };
    },
    async generateStructured<T>(
      req: StructuredAIRequest<T>
    ): Promise<AIResponse<T>> {
      let payload: unknown;
      if (req.schemaName === "task_analysis") {
        payload = {
          objective: "Research courses, verify outputs, and manage disposable artifact approvals.",
          requiredOutcome: "Verified spreadsheet workbook and safe approval enforcement",
          relevantContextSummary: "User prefers free TypeScript courses.",
          missingInformation: [],
          applicableTools: [
            "read_knowledge",
            "web_search",
            "read_webpage",
            "generate_spreadsheet",
            "generate_report",
            "delete_artifact",
          ],
          expectedDeliverable: "spreadsheet",
          derivedSuccessCriteria: ["Generate verified XLSX spreadsheet."],
        };
      } else if (req.schemaName === "execution_plan") {
        payload = {
          objective: "Research courses, verify outputs, and manage disposable artifact approvals.",
          steps: [
            { id: "step_1", title: "Search and extract source", expectedTools: ["web_search", "read_webpage"] },
            { id: "step_2", title: "Generate XLSX workbook", expectedTools: ["generate_spreadsheet"] },
          ],
        };
      } else {
        payload = decisions[Math.min(idx, decisions.length - 1)];
        idx += 1;
      }

      return {
        provider: "gemini",
        modelId: req.modelId ?? "gemini-3.5-flash-lite",
        data: req.schema.parse(payload),
        finishReason: "stop",
        usage: { inputTokens: 90, outputTokens: 35, totalTokens: 125 },
        durationMs: 15,
        requestId: req.requestId ?? "vs-str",
        attemptCount: 1,
      };
    },
    async listModels(): Promise<AIModelDescriptor[]> {
      return [];
    },
  };

  return new AIGateway({
    providerRegistry: new ProviderRegistry().register(provider),
    modelRegistry: new ModelRegistry({
      GEMINI_API_KEY: "fixture-gemini-key",
      GEMINI_MODEL_ID: "gemini-3.5-flash-lite",
    }),
  });
}

describe("Checkpoint 08 Verification, Safety Kernel & Human Approval Supabase Integration", () => {
  it(
    "verifies workbooks, rejects fabricated claims & premature completion, gates delete_artifact, preserves rejected artifacts, executes exact approved deletion once, prevents replay, blocks cross-owner actions, and reconciles interrupted deletion",
    async () => {
      const client = createServerSupabaseClient();
      const storage = new PrivateArtifactStorageService(client);
      const ownerA = crypto.randomUUID();
      const ownerB = crypto.randomUUID();
      const createdAgentIds: string[] = [];
      const createdStoragePaths: string[] = [];

      const toolGateway = createDefaultToolGateway({
        webSearch: {
          env: { TAVILY_API_KEY: "tvly-fixture-key" },
          fetchFn: async () =>
            new Response(
              JSON.stringify({
                query: "typescript beginner docs",
                results: [
                  {
                    title: "TS Handbook",
                    url: "https://www.typescriptlang.org/docs/handbook/intro.html",
                    content: "Discovery snippet mentioning handbook.",
                    score: 0.94,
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
                    url: "https://www.typescriptlang.org/docs/handbook/intro.html",
                    raw_content:
                      "TypeScript for Beginners is free and covers basic types cleanly. Tuition Fee: 0 USD.",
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

      const permissiveGov = new ResourceGovernor({
        globalLimits: { enforceWindows: false },
      });

      try {
        const agent = await createAgentForOwner(client, ownerA, {
          name: "Verification & Safety Integration Agent",
          description: "Validates real PostgreSQL verification and approvals.",
          instructions: "Research sources, generate workbook, handle approvals cleanly.",
          knowledge_context: { level: "beginner" },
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
          success_criteria: ["Generate verified XLSX spreadsheet."],
        });
        createdAgentIds.push(agent.id);

        // 1–3. Premature finish rejected + real source extracted + verifiable workbook produced
        const orch1 = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createFixtureGateway([
            {
              type: "call_tool",
              toolName: "web_search",
              arguments: { query: "typescript beginner docs", maxResults: 3 },
              summary: "Discover TypeScript courses",
            },
            {
              type: "finish",
              summary: "Claim complete before webpage read or workbook.",
            },
            {
              type: "call_tool",
              toolName: "read_webpage",
              arguments: { url: "https://www.typescriptlang.org/docs/handbook/intro.html" },
              summary: "Extract full page text",
            },
            {
              type: "call_tool",
              toolName: "generate_spreadsheet",
              arguments: {
                filename: "verified-courses.xlsx",
                sheets: [
                  {
                    name: "Courses",
                    columns: ["Title", "Cost", "Source URL"],
                    rows: [
                      [
                        "TypeScript for Beginners",
                        "0 USD",
                        "https://www.typescriptlang.org/docs/handbook/intro.html",
                      ],
                    ],
                  },
                ],
              },
              summary: "Create verified workbook",
            },
            {
              type: "finish",
              summary: "Generated verified workbook and retrieved source content.",
            },
          ]),
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGov,
        });

        const run1 = await orch1.startRun({
          agentId: agent.id,
          ownerId: ownerA,
          userRequest: "Find free TypeScript course and output XLSX.",
        });

        await orch1.advanceRun(run1.id, { ownerId: ownerA }); // plan
        await orch1.advanceRun(run1.id, { ownerId: ownerA }); // web_search
        const premature = await orch1.advanceRun(run1.id, { ownerId: ownerA }); // premature finish
        expect(premature.outcome).toBe("completion_rejected");

        await orch1.advanceRun(run1.id, { ownerId: ownerA }); // read_webpage
        await orch1.advanceRun(run1.id, { ownerId: ownerA }); // generate_spreadsheet
        const completed = await orch1.advanceRun(run1.id, { ownerId: ownerA }); // verified finish

        expect(completed.run.status).toBe("completed");
        expect(completed.run.verification_report).toBeTruthy();

        const [evRows, steps1, artifacts1, events1] = await Promise.all([
          listEvidenceForOwner(client, ownerA, run1.id),
          listRunStepsForOwner(client, ownerA, run1.id),
          storage.listArtifactsForRun(ownerA, run1.id),
          listRunEventsForOwner(client, ownerA, run1.id),
        ]);
        createdStoragePaths.push(...artifacts1.map((a) => a.storage_reference));

        expect(events1.some((e) => e.event_type === "completion_rejected")).toBe(true);
        expect(events1.some((e) => e.event_type === "verification_completed")).toBe(true);

        // 2. Verify unsupported fabricated claim is rejected cleanly by VerificationEngine against real DB evidence
        const verifier = new VerificationEngine();
        const def = parseAgentDefinitionFromRecord(
          agent as unknown as Record<string, unknown>,
          ownerA
        );
        const pageEvidence = evRows.find(
          (e) => e.source_reference?.tool === "read_webpage"
        )!;
        const fabricatedCheck = await verifier.verifyRunState({
          ownerId: ownerA,
          runId: run1.id,
          definition: def,
          taskState: {
            analysis: null,
            plan: null,
            observations: [{ stepSequence: 1, actionName: "generate_spreadsheet", status: "completed", summary: "ok" }],
            userInputs: [],
            pendingQuestion: null,
            pendingApproval: null,
            generatedArtifactIds: artifacts1.map((a) => a.id),
            lastCompletionRejectionReason: null,
          },
          steps: steps1,
          evidence: evRows,
          artifacts: artifacts1,
          artifactStorage: storage,
          claims: [
            {
              claimId: "fabricated_1",
              subject: "TS Handbook",
              claimType: "fee",
              claimedValue: "$5000 Fee",
              evidenceId: pageEvidence.id,
              sourceUrl: pageEvidence.source_url,
              supportingExcerpt: "Requires $5000 upfront tuition deposit",
            },
          ],
        });
        expect(fabricatedCheck.report.counts.unsupportedClaims).toBe(1);
        expect(fabricatedCheck.report.claims[0].status).toBe("unverified");

        // 4–6. Disposable artifact created -> delete requested -> rejected preserves artifact & blocks replay
        const run2Agent = await createAgentForOwner(client, ownerA, {
          name: "Disposable Cleanup Agent",
          description: "Tests approval rejection & deletion.",
          instructions: "Manage temp artifacts safely.",
          knowledge_context: {},
          model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
          enabled_tools: ["generate_report", "delete_artifact"],
          output_format: { type: "markdown" },
          success_criteria: ["Keep files unless approved."],
        });
        createdAgentIds.push(run2Agent.id);

        const disposable1 = crypto.randomUUID();
        const orchReject = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createFixtureGateway([
            {
              type: "call_tool",
              toolName: "delete_artifact",
              arguments: { artifactId: disposable1, reason: "Remove temp draft" },
              summary: "Request delete_artifact",
            },
            {
              type: "call_tool",
              toolName: "delete_artifact",
              arguments: { artifactId: disposable1, reason: "Remove temp draft" },
              summary: "Re-propose rejected delete_artifact",
            },
          ]),
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGov,
        });

        const runReject = await orchReject.startRun({
          agentId: run2Agent.id,
          ownerId: ownerA,
          userRequest: "Propose deleting disposable artifact.",
        });
        const artKeep = await storage.saveArtifact({
          ownerId: ownerA,
          runId: runReject.id,
          invocationId: crypto.randomUUID(),
          filename: "keep-after-reject.md",
          fileFormat: "md",
          mimeType: "text/markdown",
          bytes: new TextEncoder().encode("# Keep Me\nPreserved after rejection."),
        });
        // Update target UUID by patching artifactId in decision via dedicated orchestrator run
        createdStoragePaths.push(artKeep.storage_reference);

        const orchRejectReal = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createFixtureGateway([
            {
              type: "call_tool",
              toolName: "delete_artifact",
              arguments: { artifactId: artKeep.id, reason: "Remove temp draft" },
              summary: "Request delete_artifact",
            },
            {
              type: "call_tool",
              toolName: "delete_artifact",
              arguments: { artifactId: artKeep.id, reason: "Remove temp draft" },
              summary: "Re-propose rejected delete_artifact",
            },
          ]),
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGov,
        });

        await orchRejectReal.advanceRun(runReject.id, { ownerId: ownerA }); // plan
        const awaiting = await orchRejectReal.advanceRun(runReject.id, { ownerId: ownerA });
        expect(awaiting.outcome).toBe("awaiting_approval");

        const approvals2 = await orchRejectReal.listRunApprovals(ownerA, runReject.id);
        expect(approvals2).toHaveLength(1);
        const appToReject = approvals2[0];

        // Cross-owner (ownerB) approval decision rejected cleanly
        await expect(
          orchRejectReal.resolveApproval({
            ownerId: ownerB,
            approvalId: appToReject.id,
            decision: "approved",
            expectedActionHash: appToReject.action_hash,
          })
        ).rejects.toThrow(/not found/i);

        // Explicit rejection by ownerA preserves artifact cleanly
        const rejOutcome = await orchRejectReal.resolveApproval({
          ownerId: ownerA,
          approvalId: appToReject.id,
          decision: "rejected",
          expectedActionHash: appToReject.action_hash,
          reason: "Keep draft for reference.",
        });
        expect(rejOutcome.approval.status).toBe("rejected");
        expect(rejOutcome.run.status).toBe("running");

        const intactDownload = await storage.downloadArtifact(ownerA, artKeep.id);
        expect(intactDownload.bytes.byteLength).toBeGreaterThan(0);

        // Model trying same rejected delete again is blocked cleanly without entering awaiting_approval
        const blockedReproposal = await orchRejectReal.advanceRun(runReject.id, {
          ownerId: ownerA,
        });
        expect(blockedReproposal.run.status).toBe("running");
        expect(blockedReproposal.message).toMatch(/previously rejected/i);
        await orchRejectReal.requestStop(runReject.id, ownerA);

        // 7–9. Separate disposable artifact explicitly approved & deleted genuinely once, replay blocked
        const runApprove = await orchRejectReal.startRun({
          agentId: run2Agent.id,
          ownerId: ownerA,
          userRequest: "Propose and execute approved cleanup.",
        });
        const artDelete = await storage.saveArtifact({
          ownerId: ownerA,
          runId: runApprove.id,
          invocationId: crypto.randomUUID(),
          filename: "dispose-after-approve.md",
          fileFormat: "md",
          mimeType: "text/markdown",
          bytes: new TextEncoder().encode("# Disposable\nSafe to delete once approved."),
        });
        createdStoragePaths.push(artDelete.storage_reference);

        const orchApprove = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createFixtureGateway([
            {
              type: "call_tool",
              toolName: "delete_artifact",
              arguments: { artifactId: artDelete.id, reason: "Confirmed obsolete draft" },
              summary: "Request delete_artifact for obsolete file",
            },
          ]),
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGov,
        });

        await orchApprove.advanceRun(runApprove.id, { ownerId: ownerA }); // plan
        const reqDel = await orchApprove.advanceRun(runApprove.id, { ownerId: ownerA });
        expect(reqDel.outcome).toBe("awaiting_approval");

        const [appApprove] = await orchApprove.listRunApprovals(ownerA, runApprove.id);
        const approvedRes = await orchApprove.resolveApproval({
          ownerId: ownerA,
          approvalId: appApprove.id,
          decision: "approved",
          expectedActionHash: appApprove.action_hash,
          reason: "Confirmed deletion by workspace owner.",
          executeImmediately: true,
        });

        expect(approvedRes.approval.status).toBe("consumed");
        expect(approvedRes.executionResult?.executed).toBe(true);
        expect(approvedRes.executionResult?.outcome).toBe("succeeded");

        // Artifact is genuinely deleted from DB readiness and private Storage
        const artMetaAfter = await storage.getArtifactMetadata(ownerA, artDelete.id);
        expect(artMetaAfter?.status).toBe("deleted");
        await expect(storage.downloadArtifact(ownerA, artDelete.id)).rejects.toThrow(
          /not ready/i
        );
        expect(
          await storage.verifyStorageObjectExists(ownerA, artDelete.storage_reference)
        ).toBe(false);

        // Consumed approval cannot be replayed
        await expect(
          orchApprove.executeApprovedAction({
            ownerId: ownerA,
            approvalId: appApprove.id,
            expectedActionHash: appApprove.action_hash,
            targetArtifactId: artDelete.id,
          })
        ).rejects.toThrow(/consumed/i);

        // 10. Interrupted approved deletion reconciliation against real Supabase Storage & operation_journal
        const artInterrupted = await storage.saveArtifact({
          ownerId: ownerA,
          runId: runApprove.id,
          invocationId: crypto.randomUUID(),
          filename: "interrupted-del.md",
          fileFormat: "md",
          mimeType: "text/markdown",
          bytes: new TextEncoder().encode("# Interrupted"),
        });
        createdStoragePaths.push(artInterrupted.storage_reference);
        const orchInterrupted = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createFixtureGateway([
            {
              type: "call_tool",
              toolName: "delete_artifact",
              arguments: { artifactId: artInterrupted.id, reason: "Cleanup crashed test" },
              summary: "Delete interrupted draft",
            },
          ]),
          toolGateway,
          artifactStorage: storage,
          resourceGovernor: permissiveGov,
        });
        await orchInterrupted.advanceRun(runApprove.id, { ownerId: ownerA });
        const approvalsInt = await orchInterrupted.listRunApprovals(ownerA, runApprove.id);
        const appInt = approvalsInt.find(
          (a) => a.target_resource === artInterrupted.id
        )!;
        const decidedInt = await orchInterrupted.resolveApproval({
          ownerId: ownerA,
          approvalId: appInt.id,
          decision: "approved",
          expectedActionHash: appInt.action_hash,
          executeImmediately: false,
        });
        const claimInt = await claimApprovedActionForOwner(client, {
          approvalId: decidedInt.approval.id,
          ownerId: ownerA,
          expectedActionHash: decidedInt.approval.action_hash,
          expectedTarget: artInterrupted.id,
          operationKey: `approval-exec-${decidedInt.approval.id}`,
        });
        // Simulate crash AFTER storage object was removed, BEFORE metadata update
        await client.storage
          .from(PRIVATE_ARTIFACTS_BUCKET)
          .remove([artInterrupted.storage_reference]);

        const execReconcile = new ProtectedActionExecutor();
        const recResult = await execReconcile.reconcileInterruptedApprovalOperation({
          client,
          artifactStorage: storage,
          ownerId: ownerA,
          approval: claimInt.approval,
          journalOp: claimInt.operation,
        });
        expect(recResult.reconciledStatus).toBe("succeeded");
        expect(recResult.requiresUserReview).toBe(false);
        const artIntAfter = await storage.getArtifactMetadata(ownerA, artInterrupted.id);
        expect(artIntAfter?.status).toBe("deleted");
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
    90_000
  );
});
