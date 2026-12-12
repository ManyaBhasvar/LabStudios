import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { createDefaultOrchestrator } from "@/core/harness/orchestrator";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import { createAgentForOwner, deleteAgentForOwner } from "@/lib/database/agents";
import { listCheckpointsForOwner } from "@/lib/database/checkpoints";
import { listEvidenceForOwner } from "@/lib/database/evidence";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import { createServerSupabaseClient } from "@/lib/supabase/server";

describe("CoreAgentOrchestrator live end-to-end agent execution", () => {
  it(
    "runs Course Research Assistant end-to-end with real Gemini, Tavily, ExcelJS, and Supabase",
    async () => {
      const startedAt = Date.now();
      const client = createServerSupabaseClient();
      const storage = new PrivateArtifactStorageService(client);
      const orchestrator = createDefaultOrchestrator({
        supabaseClient: client,
        artifactStorage: storage,
      });

      const ownerId = crypto.randomUUID();
      const createdAgentIds: string[] = [];
      const createdStoragePaths: string[] = [];

      const agent = await createAgentForOwner(client, ownerId, {
        name: "Course Research Assistant",
        description:
          "Researches beginner technical learning resources from live sources and compiles verified comparison spreadsheets.",
        instructions: [
          "You are a concise Course Research Assistant.",
          "1. Call read_knowledge first to check saved learner preferences.",
          "2. Use web_search once (maxResults: 3) to find 2 reputable free beginner JavaScript or TypeScript learning resources.",
          "3. Use read_webpage on one of the top URLs from web_search to verify details.",
          "4. Call generate_spreadsheet with filename 'course-comparison.xlsx' and a worksheet named 'Courses' containing columns ['Course Name', 'Provider', 'Cost', 'Level', 'Source URL'] and verified rows from your research.",
          "5. After generate_spreadsheet succeeds, call finish.",
          "Do not ask unnecessary clarifying questions unless critical details are completely absent.",
        ].join("\n"),
        knowledge_context: {
          learnerLevel: "complete beginner",
          preferredTopics: ["JavaScript", "TypeScript"],
          budgetConstraint: "free only",
          requiredLanguage: "English",
        },
        model_config: {
          provider: "gemini",
          modelId: process.env.GEMINI_MODEL_ID || "gemini-3.5-flash-lite",
          temperature: 0.1,
        },
        enabled_tools: [
          "read_knowledge",
          "web_search",
          "read_webpage",
          "generate_spreadsheet",
        ],
        output_format: { type: "spreadsheet" },
        success_criteria: [
          "Read learner preferences via read_knowledge.",
          "Discover and inspect at least one live course source.",
          "Generate and save a valid XLSX spreadsheet artifact.",
        ],
        resource_config: {
          maxSteps: 12,
          maxSearches: 3,
          maxWebpageReads: 3,
          maxToolExecutionMs: 90_000,
          maxModelCalls: 15,
        },
      });
      createdAgentIds.push(agent.id);

      try {
        let run = await orchestrator.startRun({
          ownerId,
          agentId: agent.id,
          userRequest:
            "Research 2 reliable free beginner JavaScript courses using our saved preferences, verify at least one source webpage, and create an Excel comparison spreadsheet.",
        });

        let stepsTaken = 0;
        while (stepsTaken < 14) {
          const advance = await orchestrator.advanceRun(run.id, { ownerId });
          run = advance.run;
          stepsTaken += 1;
          console.info(
            "[agent-live] step",
            stepsTaken,
            advance.outcome,
            run.status,
            advance.message
          );

          if (advance.outcome === "awaiting_input") {
            run = await orchestrator.submitUserInput(
              run.id,
              ownerId,
              "Free self-paced English online courses for complete beginners are ideal."
            );
            continue;
          }

          if (
            advance.outcome === "completed" ||
            advance.outcome === "partially_completed" ||
            advance.outcome === "failed" ||
            advance.outcome === "stopped"
          ) {
            break;
          }
        }

        const [steps, events, checkpoints, evidenceRows, artifacts] =
          await Promise.all([
            listRunStepsForOwner(client, ownerId, run.id),
            listRunEventsForOwner(client, ownerId, run.id),
            listCheckpointsForOwner(client, ownerId, run.id),
            listEvidenceForOwner(client, ownerId, run.id),
            storage.listArtifactsForRun(ownerId, run.id),
          ]);

        for (const artifact of artifacts) {
          createdStoragePaths.push(artifact.storage_reference);
        }

        const toolsCalled = steps.map((s) => `${s.action_name}:${s.status}`);
        const harnessEvents = events
          .filter((e) =>
            [
              "harness_compiled",
              "harness_reconfigured",
              "toolset_changed",
              "skill_activated",
              "skill_deactivated",
              "context_optimized",
              "loop_detected",
              "plan_revised",
            ].includes(e.event_type)
          )
          .map((e) => e.event_type);
        const contextMetrics = events
          .filter((e) => e.event_type === "context_optimized")
          .map((e) => e.metadata);
        console.info(
          "[agent-live] Execution summary:",
          JSON.stringify({
            finalStatus: run.status,
            durationMs: Date.now() - startedAt,
            totalSteps: run.total_steps,
            totalTokens: run.total_tokens,
            harnessVersion: run.harness_config_version,
            finalHarnessConfig: run.harness_config,
            harnessEvents,
            contextMetrics,
            toolsCalled,
            evidenceCount: evidenceRows.length,
            artifactCount: artifacts.length,
            checkpointCount: checkpoints.length,
          })
        );

        expect(run.status).toBe("completed");
        expect(run.harness_config_version).toBeGreaterThanOrEqual(2);
        expect(steps.some((s) => s.action_name === "generate_spreadsheet" && s.status === "completed")).toBe(true);
        expect(artifacts.length).toBeGreaterThanOrEqual(1);
        expect(events.map((e) => e.event_sequence)).toEqual(
          events.map((_, idx) => idx + 1)
        );
        expect(events.some((e) => e.event_type === "harness_compiled")).toBe(true);
        expect(events.some((e) => e.event_type === "harness_reconfigured")).toBe(true);
        expect(events.some((e) => e.event_type === "toolset_changed")).toBe(true);
        expect(events.some((e) => e.event_type === "plan_created")).toBe(true);
        expect(events.some((e) => e.event_type === "run_completed")).toBe(true);

        const xlsxArtifact = artifacts.find((a) => a.file_format === "xlsx");
        expect(xlsxArtifact).toBeDefined();

        const downloaded = await storage.downloadArtifact(
          ownerId,
          xlsxArtifact!.id
        );
        expect(downloaded.bytes.byteLength).toBeGreaterThan(500);

        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(downloaded.bytes as unknown as ArrayBuffer);
        expect(workbook.worksheets.length).toBeGreaterThanOrEqual(1);
        const firstSheet = workbook.worksheets[0];
        expect(firstSheet.rowCount).toBeGreaterThanOrEqual(2);
      } finally {
        if (createdStoragePaths.length > 0) {
          await client.storage
            .from(PRIVATE_ARTIFACTS_BUCKET)
            .remove(createdStoragePaths);
        }
        for (const agentId of createdAgentIds) {
          await deleteAgentForOwner(client, ownerId, agentId);
        }
      }
    },
    180_000
  );
});
