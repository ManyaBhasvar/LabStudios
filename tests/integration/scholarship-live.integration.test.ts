import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import { ResourceGovernor } from "@/core/resources/governor";
import {
  SCHOLARSHIP_WORKBOOK_SHEETS,
} from "@/core/scholarship/schemas";
import { verifyScholarshipDeliverable } from "@/core/scholarship/verification-adapter";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import { deleteAgentForOwner } from "@/lib/database/agents";
import { listCheckpointsForOwner } from "@/lib/database/checkpoints";
import { listEvidenceForOwner } from "@/lib/database/evidence";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createDefaultAIGateway } from "@/providers/gateway";
import { instantiateTemplateForOwner } from "@/templates/registry";
import {
  DEFAULT_SCHOLARSHIP_TASK_REQUEST,
  SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
} from "@/templates/scholarship-discovery/template";
import { createDefaultToolGateway } from "@/tools/index";

const RUN_LIVE = process.env.RUN_LIVE_SCHOLARSHIP_TESTS === "true";

describe.skipIf(!RUN_LIVE)(
  "Opt-In Live Scholarship Discovery Agent Execution (Real Gemini + Real Tavily + Real Supabase)",
  () => {
    it(
      "executes the Scholarship Discovery Agent end-to-end through the shared CoreAgentOrchestrator and Dynamic Harness",
      async () => {
        const startedAt = Date.now();
        const client = createServerSupabaseClient();
        const artifactStorage = new PrivateArtifactStorageService(client);
        const aiGateway = createDefaultAIGateway();
        const toolGateway = createDefaultToolGateway({
          spreadsheetGenerator: {
            storageFactory: () => artifactStorage,
          },
        });

        const ownerId = crypto.randomUUID();
        const createdAgentIds: string[] = [];
        const createdStorageRefs: string[] = [];

        try {
          const agent = await instantiateTemplateForOwner(client, ownerId, {
            templateId: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
          });
          createdAgentIds.push(agent.id);

          const orchestrator = new CoreAgentOrchestrator({
            supabaseClient: client,
            aiGateway,
            toolGateway,
            artifactStorage,
            resourceGovernor: new ResourceGovernor({
              globalLimits: { enforceWindows: false },
            }),
          });

          const run = await orchestrator.startRun({
            agentId: agent.id,
            ownerId,
            userRequest: DEFAULT_SCHOLARSHIP_TASK_REQUEST,
          });

          let currentRun = run;
          for (let i = 0; i < 16; i += 1) {
            const res = await orchestrator.advanceRun(run.id, { ownerId });
            currentRun = res.run;
            if (
              currentRun.status === "completed" ||
              currentRun.status === "partially_completed" ||
              currentRun.status === "failed" ||
              currentRun.status === "stopped"
            ) {
              break;
            }
          }

          const durationMs = Date.now() - startedAt;
          const steps = await listRunStepsForOwner(client, ownerId, run.id);
          const events = await listRunEventsForOwner(client, ownerId, run.id);
          const evidence = await listEvidenceForOwner(client, ownerId, run.id);
          const checkpoints = await listCheckpointsForOwner(client, ownerId, run.id);
          const artifacts = await artifactStorage.listArtifactsForRun(ownerId, run.id);
          for (const a of artifacts) createdStorageRefs.push(a.storage_reference);

          let workbookInspection: {
            filename: string;
            sheetNames: string[];
            shortlistRows: Array<Array<string | number | boolean | null>>;
            verificationPassed: boolean;
            verificationStatus: string;
          } | null = null;

          const readyXlsx = artifacts.find(
            (a) => a.status === "ready" && a.file_format === "xlsx"
          );

          if (readyXlsx) {
            const { bytes } = await artifactStorage.downloadArtifact(
              ownerId,
              readyXlsx.id
            );
            const wb = new ExcelJS.Workbook();
            await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);

            const shortlist = wb.worksheets[0];
            const previewRows: Array<Array<string | number | boolean | null>> = [];
            if (shortlist) {
              for (let r = 1; r <= Math.min(shortlist.rowCount, 12); r += 1) {
                const rowVals: Array<string | number | boolean | null> = [];
                shortlist.getRow(r).eachCell({ includeEmpty: true }, (c) => {
                  const v = c.value;
                  rowVals.push(
                    v === null || v === undefined
                      ? null
                      : typeof v === "string" || typeof v === "number" || typeof v === "boolean"
                        ? v
                        : JSON.stringify(v)
                  );
                });
                previewRows.push(rowVals);
              }
            }

            const deliverableCheck = await verifyScholarshipDeliverable({
              ownerId,
              runId: run.id,
              artifacts: [readyXlsx],
              artifactStorage,
              evidence,
            });

            workbookInspection = {
              filename: readyXlsx.file_name,
              sheetNames: wb.worksheets.map((w) => w.name),
              shortlistRows: previewRows,
              verificationPassed: deliverableCheck.passed,
              verificationStatus: deliverableCheck.status,
            };
          }

          console.info(
            "[live-scholarship-run-report]",
            JSON.stringify(
              {
                durationMs,
                finalStatus: currentRun.status,
                totalSteps: currentRun.total_steps,
                totalToolCalls: currentRun.total_tool_calls,
                totalTokens: currentRun.total_tokens,
                usageCounters: currentRun.usage_counters,
                evidenceCount: evidence.length,
                checkpointCount: checkpoints.length,
                eventTypes: events.map((e) => e.event_type),
                toolSteps: steps.map((s) => ({
                  seq: s.step_sequence,
                  tool: s.action_name,
                  status: s.status,
                  durationMs:
                    s.started_at && s.completed_at
                      ? Math.max(
                          0,
                          new Date(s.completed_at).getTime() -
                            new Date(s.started_at).getTime()
                        )
                      : null,
                })),
                artifacts: artifacts.map((a) => ({
                  name: a.file_name,
                  format: a.file_format,
                  size: a.file_size,
                  status: a.status,
                })),
                workbookInspection,
              },
              null,
              2
            )
          );

          expect(["completed", "partially_completed"]).toContain(currentRun.status);
          expect(steps.some((s) => s.action_name === "read_knowledge")).toBe(true);
          expect(steps.some((s) => s.action_name === "web_search")).toBe(true);
          expect(steps.some((s) => s.action_name === "read_webpage")).toBe(true);
          expect(readyXlsx).toBeDefined();
          expect(workbookInspection?.sheetNames).toEqual([
            ...SCHOLARSHIP_WORKBOOK_SHEETS,
          ]);
        } finally {
          if (createdStorageRefs.length > 0) {
            await client.storage
              .from(PRIVATE_ARTIFACTS_BUCKET)
              .remove(createdStorageRefs);
          }
          for (const aid of createdAgentIds) {
            await deleteAgentForOwner(client, ownerId, aid);
          }
        }
      },
      180_000
    );
  }
);
