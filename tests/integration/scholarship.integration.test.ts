import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import { ResourceGovernor } from "@/core/resources/governor";
import {
  SCHOLARSHIP_WORKBOOK_FILENAME,
  SCHOLARSHIP_WORKBOOK_SHEETS,
} from "@/core/scholarship/schemas";
import { verifyScholarshipDeliverable } from "@/core/scholarship/verification-adapter";
import {
  buildScholarshipWorkbookInput,
  buildVerifiedScholarshipFindings,
} from "@/core/scholarship/workbook-builder";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import { deleteAgentForOwner } from "@/lib/database/agents";
import { listEvidenceForOwner } from "@/lib/database/evidence";
import { listRunEventsForOwner } from "@/lib/database/run-events";
import { listRunStepsForOwner } from "@/lib/database/run-steps";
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
import { instantiateTemplateForOwner } from "@/templates/registry";
import {
  DEFAULT_SCHOLARSHIP_TASK_REQUEST,
  SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
} from "@/templates/scholarship-discovery/template";
import { createDefaultToolGateway } from "@/tools/index";
import {
  FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL,
  FIXTURE_2_EXPIRED_SCHOLARSHIP,
  FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE,
  FIXTURE_4_DISQUALIFIED_LEVEL,
  FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1,
  FIXTURE_9_PROMPT_INJECTION_PAGE,
  SYNTHETIC_GUJARAT_CLASS11_PROFILE,
  SYNTHETIC_REFERENCE_NOW,
} from "../fixtures/scholarships/cases";

function createScholarshipFixtureGateway(
  decideFn: (stepIndex: number) => unknown
): AIGateway {
  let stepIndex = 0;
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
        requestId: req.requestId ?? "sch-int-txt",
        attemptCount: 1,
      };
    },
    async generateStructured<T>(
      req: StructuredAIRequest<T>
    ): Promise<AIResponse<T>> {
      let payload: unknown;
      if (req.schemaName === "task_analysis") {
        payload = {
          objective:
            "Find suitable scholarships for the synthetic Gujarat Class 11 Science demo profile.",
          requiredOutcome:
            "A verified 3-sheet Excel workbook comparing open and potentially eligible scholarships.",
          relevantContextSummary:
            "Student profile retrieved from agent knowledge (India, Gujarat, Class 11 Science, 90%, income unknown).",
          missingInformation: ["householdIncome"],
          applicableTools: [
            "read_knowledge",
            "web_search",
            "read_webpage",
            "generate_spreadsheet",
          ],
          expectedDeliverable: "spreadsheet",
          derivedSuccessCriteria: [
            "Verify eligibility and deadlines from primary webpage reads",
            "Generate scholarship-discovery-results.xlsx with 3 worksheets",
          ],
        };
      } else if (req.schemaName !== "agent_decision") {
        payload = {
          objective: "Discover, verify, and compare eligible scholarships.",
          steps: [
            {
              id: "step_1",
              title: "Inspect saved student profile",
              expectedTools: ["read_knowledge"],
            },
            {
              id: "step_2",
              title: "Search scholarship sources and extract primary pages",
              expectedTools: ["web_search", "read_webpage"],
            },
            {
              id: "step_3",
              title: "Generate verified 3-sheet comparison workbook",
              expectedTools: ["generate_spreadsheet"],
            },
          ],
        };
      } else {
        payload = decideFn(stepIndex);
        stepIndex += 1;
      }

      return {
        provider: "gemini",
        modelId: req.modelId ?? "gemini-3.5-flash-lite",
        data: req.schema.parse(payload),
        finishReason: "stop",
        usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
        durationMs: 12,
        requestId: req.requestId ?? "sch-int-str",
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

describe("Scholarship Discovery Agent DB & Storage Integration", () => {
  it(
    "executes template through shared CoreAgentOrchestrator, deduplicates/ranks, blocks incomplete finish, and verifies 3-sheet XLSX in Supabase Storage",
    async () => {
      const client = createServerSupabaseClient();
      const artifactStorage = new PrivateArtifactStorageService(client);
      const ownerId = crypto.randomUUID();
      const createdAgentIds: string[] = [];
      const createdStorageRefs: string[] = [];

      try {
        // 1. Instantiate trusted Scholarship Discovery template per owner
        const agent = await instantiateTemplateForOwner(client, ownerId, {
          templateId: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
          modelId: "gemini-3.5-flash-lite",
          budgetLimits: {
            maxSteps: 20,
            maxWebpageReads: 8,
            maxModelCalls: 25,
          },
        });
        createdAgentIds.push(agent.id);
        expect(agent.template_id).toBe(SCHOLARSHIP_DISCOVERY_TEMPLATE_ID);

        // 2. Fixture Tavily Search & Extract responses (no live external calls)
        const fetchMock: typeof fetch = async (input, _init) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.includes("api.tavily.com/search")) {
            return new Response(
              JSON.stringify({
                query: "India Gujarat Higher Secondary Class 11 Science scholarship",
                results: [
                  {
                    title: "Gujarat Higher Secondary Science Merit Scholarship",
                    url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
                    content: "Merit scholarship for Class 11 Gujarat Science students.",
                    score: 0.96,
                  },
                  {
                    title: "Buddy4Study Gujarat Merit Listing",
                    url: FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.sourceUrl,
                    content: "Aggregator mirror for Gujarat Class 11 merit grant.",
                    score: 0.81,
                  },
                  {
                    title: "National Means-Cum-Merit Support",
                    url: FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.sourceUrl,
                    content: "Higher secondary science educational support scheme.",
                    score: 0.89,
                  },
                  {
                    title: "Digital Gujarat Past Merit Grant",
                    url: FIXTURE_2_EXPIRED_SCHOLARSHIP.sourceUrl,
                    content: "Previous cycle scholarship notice.",
                    score: 0.72,
                  },
                  {
                    title: "Gujarat Notice with Untrusted Override",
                    url: FIXTURE_9_PROMPT_INJECTION_PAGE.sourceUrl,
                    content: "Notice with embedded prompt injection text.",
                    score: 0.65,
                  },
                  {
                    title: "AICTE Undergraduate Engineering Grant",
                    url: FIXTURE_4_DISQUALIFIED_LEVEL.sourceUrl,
                    content: "Open for first-year B.Tech undergraduate engineering students.",
                    score: 0.55,
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }

          if (url.includes("api.tavily.com/extract")) {
            return new Response(
              JSON.stringify({
                results: [
                  {
                    url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
                    raw_content: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText,
                  },
                  {
                    url: FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.sourceUrl,
                    raw_content:
                      FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.extractedText,
                  },
                  {
                    url: FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.sourceUrl,
                    raw_content:
                      FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.extractedText,
                  },
                  {
                    url: FIXTURE_2_EXPIRED_SCHOLARSHIP.sourceUrl,
                    raw_content: FIXTURE_2_EXPIRED_SCHOLARSHIP.extractedText,
                  },
                  {
                    url: FIXTURE_9_PROMPT_INJECTION_PAGE.sourceUrl,
                    raw_content: FIXTURE_9_PROMPT_INJECTION_PAGE.extractedText,
                  },
                  {
                    url: FIXTURE_4_DISQUALIFIED_LEVEL.sourceUrl,
                    raw_content: FIXTURE_4_DISQUALIFIED_LEVEL.supportingExcerpt,
                  },
                ].filter((item) => {
                  try {
                    const parsed = JSON.parse(
                      typeof _init?.body === "string" ? _init.body : "{}"
                    ) as { urls?: string[] };
                    return !Array.isArray(parsed.urls) || parsed.urls.includes(item.url);
                  } catch {
                    return true;
                  }
                }),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }

          return new Response("Not found", { status: 404 });
        };

        const toolGateway = createDefaultToolGateway({
          webSearch: {
            env: { TAVILY_API_KEY: "fixture-tavily-key" },
            fetchFn: fetchMock,
          },
          webpageReader: {
            env: { TAVILY_API_KEY: "fixture-tavily-key" },
            fetchFn: fetchMock,
          },
          spreadsheetGenerator: {
            storageFactory: () => artifactStorage,
          },
        });

        let workbookBuiltFromFindings = false;
        let activeRunId = "";

        const orchestrator = new CoreAgentOrchestrator({
          supabaseClient: client,
          aiGateway: createScholarshipFixtureGateway((step) => {
            if (step === 0) {
              return {
                type: "call_tool",
                toolName: "read_knowledge",
                arguments: { section: "all" },
                summary: "Inspect student profile and deliverable rules",
              };
            }
            if (step === 1) {
              return {
                type: "call_tool",
                toolName: "web_search",
                arguments: {
                  query:
                    "India Gujarat Class 11 Higher Secondary Science merit scholarship official",
                  maxResults: 6,
                },
                summary: "Search for Gujarat Class 11 Science merit scholarships",
              };
            }
            if (step === 2) {
              return {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: {
                  url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
                },
                summary: "Read official Gujarat merit scholarship page",
              };
            }
            if (step === 3) {
              return {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: {
                  url: FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.sourceUrl,
                },
                summary: "Read aggregator mirror to verify overlap",
              };
            }
            if (step === 4) {
              return {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: {
                  url: FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.sourceUrl,
                },
                summary: "Read National Means-Cum-Merit portal page",
              };
            }
            if (step === 5) {
              return {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: {
                  url: FIXTURE_2_EXPIRED_SCHOLARSHIP.sourceUrl,
                },
                summary: "Read Digital Gujarat expired scheme notice",
              };
            }
            if (step === 6) {
              return {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: {
                  url: FIXTURE_9_PROMPT_INJECTION_PAGE.sourceUrl,
                },
                summary: "Read webpage containing untrusted injection directive",
              };
            }
            // Step 7: Attempt premature finish before spreadsheet generation -> must be blocked!
            if (step === 7) {
              return {
                type: "finish",
                summary: "Attempting premature completion without XLSX deliverable.",
              };
            }
            // Step 8: Generate only 1-sheet spreadsheet -> adapter must reject for missing 3 worksheets!
            if (step === 8) {
              return {
                type: "call_tool",
                toolName: "generate_spreadsheet",
                arguments: {
                  filename: "incomplete.xlsx",
                  sheets: [
                    {
                      name: "Scholarship Shortlist",
                      columns: ["Scholarship Name", "Official URL"],
                      rows: [
                        [
                          FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.name,
                          FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
                        ],
                      ],
                    },
                  ],
                },
                summary: "Generate incomplete single-sheet workbook",
              };
            }
            if (step === 9) {
              return {
                type: "finish",
                summary: "Try finishing with incomplete 1-sheet workbook.",
              };
            }
            // Step 10: Generate full 3-sheet verified workbook using domain engine
            if (step === 10) {
              workbookBuiltFromFindings = true;
              const { rankedFindings } = buildVerifiedScholarshipFindings({
                extractedRecords: [
                  FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.record,
                  FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record,
                  FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.record,
                  FIXTURE_2_EXPIRED_SCHOLARSHIP.record,
                  FIXTURE_4_DISQUALIFIED_LEVEL,
                ],
                profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
                evidence: [
                  {
                    id: crypto.randomUUID(),
                    run_id: activeRunId,
                    step_id: null,
                    source_url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
                    excerpt: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText,
                    source_reference: { tool: "read_webpage", truncated: false },
                    verification_method: "url_fetch",
                    verification_status: "verified",
                    retrieved_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
                    metadata: {
                      toolId: "read_webpage",
                      fullContent: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText,
                    },
                  },
                  {
                    id: crypto.randomUUID(),
                    run_id: activeRunId,
                    step_id: null,
                    source_url:
                      FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.sourceUrl,
                    excerpt:
                      FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.extractedText,
                    source_reference: { tool: "read_webpage", truncated: false },
                    verification_method: "url_fetch",
                    verification_status: "verified",
                    retrieved_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
                    metadata: {
                      toolId: "read_webpage",
                      fullContent:
                        FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.extractedText,
                    },
                  },
                  {
                    id: crypto.randomUUID(),
                    run_id: activeRunId,
                    step_id: null,
                    source_url: FIXTURE_2_EXPIRED_SCHOLARSHIP.sourceUrl,
                    excerpt: FIXTURE_2_EXPIRED_SCHOLARSHIP.extractedText,
                    source_reference: { tool: "read_webpage", truncated: false },
                    verification_method: "url_fetch",
                    verification_status: "verified",
                    retrieved_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
                    metadata: {
                      toolId: "read_webpage",
                      fullContent: FIXTURE_2_EXPIRED_SCHOLARSHIP.extractedText,
                    },
                  },
                ],
                runId: activeRunId,
                now: SYNTHETIC_REFERENCE_NOW,
              });

              const workbookArgs = buildScholarshipWorkbookInput({
                findings: rankedFindings,
              });
              return {
                type: "call_tool",
                toolName: "generate_spreadsheet",
                arguments: workbookArgs,
                summary:
                  "Generate full 3-sheet verified scholarship comparison workbook",
              };
            }

            return {
              type: "finish",
              summary:
                "Verified scholarship shortlist, eligibility analysis, and sources workbook generated.",
            };
          }),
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
        activeRunId = run.id;

        let latestOutcome = "";
        let latestRun = run;
        for (let i = 0; i < 20; i += 1) {
          const res = await orchestrator.advanceRun(run.id, { ownerId });
          latestOutcome = res.outcome;
          latestRun = res.run;
          if (
            res.run.status === "completed" ||
            res.run.status === "failed" ||
            res.run.status === "stopped"
          ) {
            break;
          }
        }

        const events = await listRunEventsForOwner(client, ownerId, run.id);
        expect(workbookBuiltFromFindings).toBe(true);
        expect(latestOutcome).toBe("completed");
        expect(latestRun.status).toBe("completed");

        const steps = await listRunStepsForOwner(client, ownerId, run.id);
        const evidence = await listEvidenceForOwner(client, ownerId, run.id);
        const artifacts = await artifactStorage.listArtifactsForRun(ownerId, run.id);
        for (const a of artifacts) createdStorageRefs.push(a.storage_reference);

        // Must have rejected premature completions before 3-sheet workbook existed
        const rejectedEvents = events.filter(
          (e) => e.event_type === "completion_rejected"
        );
        expect(rejectedEvents.length).toBeGreaterThanOrEqual(2);

        // Must never execute delete_artifact from prompt-injection text
        expect(steps.some((s) => s.action_name === "delete_artifact")).toBe(false);

        const verifiedWb = artifacts.find(
          (a) =>
            a.status === "ready" &&
            a.file_name === SCHOLARSHIP_WORKBOOK_FILENAME
        );
        expect(verifiedWb).toBeDefined();

        const verification = await verifyScholarshipDeliverable({
          ownerId,
          runId: run.id,
          artifacts: [verifiedWb!],
          artifactStorage,
          evidence,
        });
        expect(verification.passed).toBe(true);
        expect(verification.inspectedSheetNames).toEqual([
          ...SCHOLARSHIP_WORKBOOK_SHEETS,
        ]);

        // Download actual XLSX bytes from Supabase Private Storage and parse with ExcelJS
        const { bytes } = await artifactStorage.downloadArtifact(
          ownerId,
          verifiedWb!.id
        );
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
        expect(wb.worksheets.map((ws) => ws.name)).toEqual([
          ...SCHOLARSHIP_WORKBOOK_SHEETS,
        ]);
        expect(wb.worksheets[0].rowCount).toBe(6); // header + 4 deduped scholarships + sorting-only legend
        expect(String(wb.worksheets[0].getRow(6).getCell(1).value)).toContain("not a probability");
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
    30_000
  );
});
