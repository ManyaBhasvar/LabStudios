import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import { ResourceGovernor } from "@/core/resources/governor";
import { SCHOLARSHIP_WORKBOOK_FILENAME, SCHOLARSHIP_WORKBOOK_SHEETS } from "@/core/scholarship/schemas";
import {
  extractScholarshipObjectiveRequirements,
  verifyScholarshipDeliverable,
} from "@/core/scholarship/verification-adapter";
import {
  buildScholarshipWorkbookInput,
  buildVerifiedScholarshipFindings,
} from "@/core/scholarship/workbook-builder";
import { evaluateCompletionWithVerification } from "@/core/verification/completion-verifier";
import {
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import { AIGateway } from "@/providers/gateway";
import { ModelRegistry } from "@/providers/model-registry";
import { ProviderRegistry } from "@/providers/registry";
import type { AIModelDescriptor, AIProvider, AIResponse, StructuredAIRequest } from "@/providers/types";
import { SCHOLARSHIP_DISCOVERY_TEMPLATE, SCHOLARSHIP_DISCOVERY_TEMPLATE_ID } from "@/templates/scholarship-discovery/template";
import { buildWorkbookBuffer } from "@/tools/spreadsheet-generator";
import { createDefaultToolGateway } from "@/tools/index";
import type { AgentRecord } from "@/types/agent";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type { CheckpointRecord, RunEventRecord, RunRecord, RunStepRecord } from "@/types/run";
import {
  FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL,
  FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE,
  FIXTURE_6_MISSING_YEAR_DEADLINE,
  SYNTHETIC_GUJARAT_CLASS11_PROFILE,
  SYNTHETIC_REFERENCE_NOW,
} from "../../fixtures/scholarships/cases";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const RUN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeEvidenceRow(
  runId: string,
  sourceUrl: string,
  fullText: string,
  tool: "read_webpage" | "web_search" = "read_webpage"
): EvidenceRecord {
  const isDiscovery = tool === "web_search";
  return {
    id: crypto.randomUUID(),
    run_id: runId,
    step_id: null,
    source_url: sourceUrl,
    excerpt: fullText.slice(0, 400),
    source_reference: { tool, isDiscoveryOnly: isDiscovery, truncated: false },
    verification_method: isDiscovery ? "search_extract" : "url_fetch",
    verification_status: isDiscovery ? "unverified" : "verified",
    retrieved_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
    metadata: {
      toolId: tool,
      isDiscoveryOnly: isDiscovery,
      fullContent: fullText,
    },
  };
}

function makeScholarshipDefinition(): AgentDefinition {
  const tpl = SCHOLARSHIP_DISCOVERY_TEMPLATE;
  return {
    id: crypto.randomUUID(),
    ownerId: OWNER_ID,
    name: tpl.name,
    description: tpl.description,
    instructions: tpl.defaultInstructions,
    knowledgeContext: tpl.buildCreateAgentInput().knowledge_context ?? {},
    modelConfig: {
      provider: tpl.provider,
      modelId: tpl.defaultModelId,
    },
    enabledTools: [...tpl.enabledTools],
    enabledSkills: [...tpl.enabledSkills],
    outputFormat: { type: tpl.outputFormat.type },
    successCriteria: [...tpl.defaultSuccessCriteria],
    permissions: { allowDestructiveActions: false },
    resourceConfig: { ...tpl.defaultBudgetLimits },
    templateId: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
    definitionVersion: 1,
  };
}

function makeTaskState(artifactIds: string[]): RunTaskState {
  return {
    analysis: null,
    plan: null,
    observations: [
      {
        stepSequence: 1,
        actionName: "read_webpage",
        status: "completed",
        summary: "Extracted primary scholarship source.",
      },
      {
        stepSequence: 2,
        actionName: "generate_spreadsheet",
        status: "completed",
        summary: "Generated 3-sheet XLSX workbook.",
        artifactId: artifactIds[0],
      },
    ],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: artifactIds,
    lastCompletionRejectionReason: null,
  };
}

function makeCompletedStep(actionName: string): RunStepRecord {
  const now = SYNTHETIC_REFERENCE_NOW.toISOString();
  return {
    id: crypto.randomUUID(),
    run_id: RUN_ID,
    step_sequence: 1,
    action_name: actionName,
    action_fingerprint: `${actionName}:fp`,
    status: "completed",
    input_payload: {},
    output_payload: {},
    failure_info: null,
    started_at: now,
    completed_at: now,
    created_at: now,
  };
}

function makeMemoryStorage(
  artifact: ArtifactRecord,
  bytes: Uint8Array
): PrivateArtifactStorageService {
  return {
    async downloadArtifact() {
      return { artifact, bytes };
    },
  } as unknown as PrivateArtifactStorageService;
}

async function makeXlsxArtifact(
  sheets: Parameters<typeof buildWorkbookBuffer>[0]["sheets"]
): Promise<{ artifact: ArtifactRecord; bytes: Uint8Array }> {
  const { buffer } = await buildWorkbookBuffer({
    filename: SCHOLARSHIP_WORKBOOK_FILENAME,
    sheets,
  });
  const bytes = new Uint8Array(buffer);
  const artifact: ArtifactRecord = {
    id: crypto.randomUUID(),
    run_id: RUN_ID,
    owner_id: OWNER_ID,
    file_name: SCHOLARSHIP_WORKBOOK_FILENAME,
    file_format: "xlsx",
    mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    storage_reference: `owners/${OWNER_ID}/runs/${RUN_ID}/${SCHOLARSHIP_WORKBOOK_FILENAME}`,
    file_size: bytes.byteLength,
    status: "ready",
    created_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
  };
  return { artifact, bytes };
}

class InMemoryHarnessStore {
  agents: AgentRecord[] = [];
  runs: RunRecord[] = [];
  run_steps: RunStepRecord[] = [];
  run_events: RunEventRecord[] = [];
  checkpoints: CheckpointRecord[] = [];
  evidence: EvidenceRecord[] = [];
  artifacts: ArtifactRecord[] = [];
  operation_journal: Array<Record<string, unknown>> = [];
  resource_usage_windows: Array<Record<string, unknown>> = [];
  storage = new Map<string, Uint8Array>();

  asClient(): SupabaseClient {
    return createStoreSupabaseClient(this);
  }
}

function createStoreSupabaseClient(store: InMemoryHarnessStore): SupabaseClient {
    const makeBuilder = (table: string) => {
      const filters: Array<{ op: "eq" | "in"; col: string; val: unknown }> = [];
      let mode: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> | null = null;
      let orderCol: string | null = null;
      let orderAsc = true;
      let limitVal: number | null = null;

      const matches = (r: Record<string, unknown>) =>
        filters.every((f) =>
          f.op === "eq"
            ? r[f.col] === f.val
            : Array.isArray(f.val) && f.val.includes(r[f.col])
        );

      const exec = async () => {
        const rows = (store as unknown as Record<string, Record<string, unknown>[]>)[table] ?? [];
        if (mode === "insert" && payload) {
          const now = new Date().toISOString();
          const row: Record<string, unknown> =
            table === "runs"
              ? {
                  id: crypto.randomUUID(),
                  status: "pending",
                  current_stage: "understanding",
                  harness_config: {},
                  harness_config_version: 1,
                  execution_budgets: {},
                  usage_counters: {},
                  total_steps: 0,
                  total_tokens: 0,
                  total_tool_calls: 0,
                  cancellation_requested: false,
                  execution_lease_token: null,
                  execution_lease_expires_at: null,
                  started_at: null,
                  completed_at: null,
                  error_info: null,
                  checkpoint_sequence:
                    String(table) === "checkpoints"
                      ? rows.filter((r) => r.run_id === payload?.run_id).length + 1
                      : undefined,
                  created_at: now,
                  updated_at: now,
                  ...payload,
                }
              : {
                  id: crypto.randomUUID(),
                  checkpoint_sequence:
                    String(table) === "checkpoints"
                      ? rows.filter((r) => r.run_id === payload?.run_id).length + 1
                      : undefined,
                  created_at: now,
                  updated_at: now,
                  ...payload,
                };
          rows.push(row);
          return { data: row, error: null };
        }
        if (mode === "update" && payload) {
          const matched: Record<string, unknown>[] = [];
          for (const row of rows) {
            if (matches(row)) {
              Object.assign(row, payload, { updated_at: new Date().toISOString() });
              matched.push(row);
            }
          }
          return { data: matched, error: null };
        }
        let out = rows.filter(matches);
        if (orderCol) {
          const c = orderCol;
          out = out
            .map((item, idx) => ({ item, idx }))
            .sort((a, b) => {
              const av = a.item[c];
              const bv = b.item[c];
              const cmp =
                typeof av === "number" && typeof bv === "number"
                  ? av - bv
                  : String(av ?? "").localeCompare(String(bv ?? ""));
              if (cmp !== 0) return orderAsc ? cmp : -cmp;
              return orderAsc ? a.idx - b.idx : b.idx - a.idx;
            })
            .map((entry) => entry.item);
        }
        if (limitVal !== null) out = out.slice(0, limitVal);
        return { data: out, error: null };
      };

      const b = {
        select: () => b,
        insert: (p: Record<string, unknown>) => {
          mode = "insert";
          payload = p;
          return b;
        },
        update: (p: Record<string, unknown>) => {
          mode = "update";
          payload = p;
          return b;
        },
        eq: (col: string, val: unknown) => {
          filters.push({ op: "eq", col, val });
          return b;
        },
        in: (col: string, val: unknown[]) => {
          filters.push({ op: "in", col, val });
          return b;
        },
        order: (col: string, opts?: { ascending?: boolean }) => {
          orderCol = col;
          orderAsc = opts?.ascending ?? true;
          return b;
        },
        limit: (n: number) => {
          limitVal = n;
          return b;
        },
        async single() {
          const res = await exec();
          const arr = Array.isArray(res.data) ? res.data : [res.data];
          return arr[0]
            ? { data: { ...arr[0] }, error: null }
            : { data: null, error: { code: "PGRST116", message: "No row" } };
        },
        async maybeSingle() {
          const res = await exec();
          const arr = Array.isArray(res.data) ? res.data : [res.data];
          return { data: arr[0] ? { ...arr[0] } : null, error: null };
        },
        then<T1 = unknown, T2 = never>(
          onf?: ((v: { data: unknown; error: unknown }) => T1 | PromiseLike<T1>) | null,
          onr?: ((r: unknown) => T2 | PromiseLike<T2>) | null
        ) {
          return exec().then(onf, onr);
        },
      };
      return b;
    };

    return {
      from: (table: string) => makeBuilder(table),
      storage: {
        from: () => ({
          async upload(path: string, bytes: Uint8Array) {
            store.storage.set(path, new Uint8Array(bytes));
            return { data: { path }, error: null };
          },
          async download(path: string) {
            const bytes = store.storage.get(path);
            if (!bytes) return { data: null, error: { message: "Not found" } };
            return {
              data: {
                async arrayBuffer() {
                  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
                },
              },
              error: null,
            };
          },
        }),
      },
      async rpc(fnName: string, args: Record<string, unknown>) {
        if (fnName === "acquire_run_lease") {
          const run = store.runs.find((r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id);
          if (!run) return { data: { acquired: false, conflict_reason: "RUN_NOT_FOUND", run: null }, error: null };
          run.execution_lease_token = String(args.p_lease_token);
          run.execution_lease_expires_at = new Date(Date.now() + 60_000).toISOString();
          return { data: { acquired: true, conflict_reason: null, recovered_expired_lease: false, run: { ...run } }, error: null };
        }
        if (fnName === "reserve_operation_resources") {
          const opId = crypto.randomUUID();
          const op = {
            id: opId,
            run_id: args.p_run_id,
            owner_id: args.p_owner_id,
            step_sequence: Number(args.p_step_sequence ?? 0),
            operation_key: String(args.p_operation_key ?? ""),
            operation_type: String(args.p_operation_type ?? ""),
            status: "started",
            reserved_model_attempts: Number(args.p_reserve_model_attempts ?? 0),
            reserved_tool_attempts: Number(args.p_reserve_tool_attempts ?? 0),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          store.operation_journal.push(op);
          return {
            data: {
              reserved: true,
              already_exists: false,
              quota_scope: null,
              reason: null,
              operation: op,
            },
            error: null,
          };
        }
        if (fnName === "reconcile_operation_journal") {
          const op = store.operation_journal.find(
            (o) => o.id === args.p_operation_id && o.owner_id === args.p_owner_id
          );
          if (op) {
            op.status = args.p_status;
            op.updated_at = new Date().toISOString();
          }
          return { data: op ?? null, error: null };
        }
        if (fnName === "release_run_lease") {
          const run = store.runs.find((r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id);
          if (run && run.execution_lease_token === args.p_lease_token) {
            run.execution_lease_token = null;
            run.execution_lease_expires_at = null;
          }
          return { data: { released: true }, error: null };
        }
        if (fnName === "commit_run_advance") {
          const run = store.runs.find((r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id);
          if (!run || run.execution_lease_token !== args.p_lease_token) {
            return { data: { committed: false, reason: "LEASE_MISMATCH" }, error: null };
          }
          const now = new Date().toISOString();
          run.status = args.p_next_status as RunRecord["status"];
          run.current_stage = String(args.p_next_stage);
          run.usage_counters = args.p_usage_counters as Record<string, unknown>;
          run.total_steps = Number(args.p_total_steps ?? 0);
          run.total_tokens = Number(args.p_total_tokens ?? 0);
          run.total_tool_calls = Number(args.p_total_tool_calls ?? 0);
          if (args.p_verification_report) {
            run.verification_report = args.p_verification_report as Record<string, unknown>;
          }
          if (args.p_harness_config) {
            run.harness_config = args.p_harness_config as Record<string, unknown>;
          }
          if (typeof args.p_harness_config_version === "number") {
            run.harness_config_version = args.p_harness_config_version;
          }
          if (args.p_mark_completed) {
            run.completed_at = now;
          }
          run.execution_lease_token = null;
          run.execution_lease_expires_at = null;
          run.updated_at = now;

          let stepId: string | null = null;
          if (args.p_step) {
            const s = args.p_step as Record<string, unknown>;
            stepId = crypto.randomUUID();
            store.run_steps.push({
              id: stepId,
              run_id: run.id,
              step_sequence: store.run_steps.length + 1,
              action_name: String(s.action_name),
              action_fingerprint: String(s.action_fingerprint ?? ""),
              status: s.status as RunStepRecord["status"],
              input_payload: (s.input_payload as Record<string, unknown>) ?? {},
              output_payload: (s.output_payload as Record<string, unknown> | null) ?? null,
              failure_info: (s.failure_info as Record<string, unknown> | null) ?? null,
              started_at: now,
              completed_at: now,
              created_at: now,
            });
          }
          const evs = (args.p_evidence as Array<Record<string, unknown>> | null) ?? [];
          for (const ev of evs) {
            store.evidence.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              step_id: stepId,
              source_url: String(ev.source_url ?? ""),
              excerpt: String(ev.excerpt ?? ""),
              source_reference: (ev.source_reference as Record<string, unknown>) ?? {},
              verification_method: String(
                ev.verification_method ?? "url_fetch"
              ) as EvidenceRecord["verification_method"],
              verification_status: (ev.verification_status as EvidenceRecord["verification_status"]) ?? "verified",
              retrieved_at: String(ev.retrieved_at ?? now),
              metadata: (ev.metadata as Record<string, unknown>) ?? {},
            });
          }
          const events = (args.p_events as Array<Record<string, unknown>> | null) ?? [];
          for (const e of events) {
            store.run_events.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              event_sequence: store.run_events.length + 1,
              event_type: e.event_type as RunEventRecord["event_type"],
              message: String(e.message),
              metadata: (e.metadata as Record<string, unknown>) ?? {},
              created_at: now,
            });
          }
          const cp = args.p_checkpoint as Record<string, unknown> | null;
          if (cp) {
            store.checkpoints.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              checkpoint_sequence:
                store.checkpoints.filter((c) => c.run_id === run.id).length + 1,
              completed_step_index: Number(cp.completed_step_index ?? 0),
              harness_config: (cp.harness_config as Record<string, unknown>) ?? {},
              task_state: cp.task_state as Record<string, unknown>,
              created_at: now,
            } as CheckpointRecord);
          }
          return { data: { committed: true, step_id: stepId, run: { ...run } }, error: null };
        }
        return { data: null, error: null };
      },
    } as unknown as SupabaseClient;
}

describe("Scholarship Completion Status & Objective Verification Regressions (Cases A-E)", () => {
  it("parses requested open scholarship quantities cleanly while distinguishing general assessments", () => {
    expect(
      extractScholarshipObjectiveRequirements(
        "Find two verified currently open scholarships for my profile."
      )
    ).toEqual({
      requestedCount: 2,
      requiresVerifiedOpen: true,
      minVerifiedOpenRequired: 2,
      isGeneralAssessment: false,
    });

    expect(
      extractScholarshipObjectiveRequirements(
        "Find verified open scholarships matching my academic profile."
      )
    ).toEqual({
      requestedCount: null,
      requiresVerifiedOpen: true,
      minVerifiedOpenRequired: 1,
      isGeneralAssessment: false,
    });

    expect(
      extractScholarshipObjectiveRequirements(
        "Provide a general research assessment of Class 11 scholarships even if no currently open opportunities are confirmed."
      )
    ).toEqual({
      requestedCount: null,
      requiresVerifiedOpen: false,
      minVerifiedOpenRequired: 0,
      isGeneralAssessment: true,
    });
  });

  it("Case A: marks run completed when two distinct verified open suitable scholarships are backed by primary evidence", async () => {
    const evidence: EvidenceRecord[] = [
      makeEvidenceRow(RUN_ID, FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl, FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText),
      makeEvidenceRow(RUN_ID, FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.sourceUrl, FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.extractedText),
    ];

    const { rankedFindings } = buildVerifiedScholarshipFindings({
      extractedRecords: [
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record,
        FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.record,
      ],
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      evidence,
      runId: RUN_ID,
      now: SYNTHETIC_REFERENCE_NOW,
    });

    const wbInput = buildScholarshipWorkbookInput({ findings: rankedFindings });
    const { artifact, bytes } = await makeXlsxArtifact(wbInput.sheets);

    const res = await evaluateCompletionWithVerification({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      definition: makeScholarshipDefinition(),
      taskState: makeTaskState([artifact.id]),
      steps: [makeCompletedStep("read_webpage"), makeCompletedStep("generate_spreadsheet")],
      evidence,
      artifacts: [artifact],
      artifactStorage: makeMemoryStorage(artifact, bytes),
      userRequest: "Find two verified currently open scholarships for my Class 11 profile.",
    });

    expect(res.passed).toBe(true);
    expect(res.outcome).toBe("completed");
    expect(res.report.status).toBe("verified");
  });

  it("Case B: rejects premature finish when 1 of 2 requested verified open scholarships is found, continues bounded research, and concludes partially_completed when no 2nd match exists", async () => {
    const store = new InMemoryHarnessStore();
    const client = store.asClient();
    const tpl = SCHOLARSHIP_DISCOVERY_TEMPLATE;
    const builtInput = tpl.buildCreateAgentInput();
    const now = new Date().toISOString();
    const agentId = crypto.randomUUID();
    store.agents.push({
      id: agentId,
      owner_id: OWNER_ID,
      name: tpl.name,
      description: tpl.description,
      instructions: tpl.defaultInstructions,
      knowledge_context: builtInput.knowledge_context ?? {},
      model_config: { provider: tpl.provider, modelId: tpl.defaultModelId },
      enabled_tools: [...tpl.enabledTools],
      enabled_skills: [...tpl.enabledSkills],
      output_format: { type: tpl.outputFormat.type },
      success_criteria: [...tpl.defaultSuccessCriteria],
      permissions: { allowDestructiveActions: false },
      resource_config: { ...tpl.defaultBudgetLimits, maxSteps: 12, maxModelCalls: 16 },
      template_id: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
      definition_version: 1,
      created_at: now,
      updated_at: now,
    });

    const artifactStorage = new PrivateArtifactStorageService(client);

    let stepCall = 0;
    const aiGateway = new AIGateway({
      providerRegistry: new ProviderRegistry().register({
        id: "gemini",
        async generateText() {
          return { provider: "gemini", modelId: "gemini-3.5-flash-lite", data: "ok", finishReason: "stop", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }, durationMs: 5, requestId: "t", attemptCount: 1 } as AIResponse<string>;
        },
        async generateStructured<T>(req: StructuredAIRequest<T>): Promise<AIResponse<T>> {
          let payload: unknown;
          if (req.schemaName === "task_analysis") {
            payload = {
              objective: "Find two verified currently open scholarships for Class 11 Gujarat student.",
              requiredOutcome: "Verified 3-sheet workbook with 2 open scholarships",
              relevantContextSummary: "Class 11 Science Gujarat",
              missingInformation: [],
              applicableTools: ["web_search", "read_webpage", "generate_spreadsheet"],
              expectedDeliverable: "spreadsheet",
              derivedSuccessCriteria: ["Find 2 verified open scholarships"],
            };
          } else if (req.schemaName === "execution_plan") {
            payload = {
              objective: "Find two verified currently open scholarships",
              steps: [
                { id: "s1", title: "Search and extract open scholarships", expectedTools: ["web_search", "read_webpage"] },
                { id: "s2", title: "Generate 3-sheet workbook", expectedTools: ["generate_spreadsheet"] },
              ],
            };
          } else {
            stepCall += 1;
            if (stepCall === 1) {
              payload = {
                type: "call_tool",
                toolName: "web_search",
                arguments: { query: "Gujarat Class 11 scholarship open", maxResults: 3 },
                summary: "Search Gujarat scholarships",
              };
            } else if (stepCall === 2) {
              payload = {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: { url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl },
                summary: "Read primary Gujarat scholarship page",
              };
            } else if (stepCall === 3) {
              const runCur = store.runs[0].id;
              const findings = buildVerifiedScholarshipFindings({
                extractedRecords: [FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record],
                profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
                evidence: store.evidence.filter((e) => e.run_id === runCur),
                runId: runCur,
                now: SYNTHETIC_REFERENCE_NOW,
              });
              payload = {
                type: "call_tool",
                toolName: "generate_spreadsheet",
                arguments: buildScholarshipWorkbookInput({ findings: findings.rankedFindings }),
                summary: "Generate partial 1-match workbook",
              };
            } else {
              payload = {
                type: "finish",
                summary: "Proposing completion with 1 discovered open scholarship.",
              };
            }
          }
          return {
            provider: "gemini",
            modelId: "gemini-3.5-flash-lite",
            data: req.schema.parse(payload),
            finishReason: "stop",
            usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60 },
            durationMs: 5,
            requestId: "str",
            attemptCount: 1,
          };
        },
        async listModels(): Promise<AIModelDescriptor[]> {
          return [];
        },
      } satisfies AIProvider),
      modelRegistry: new ModelRegistry({ GEMINI_API_KEY: "test", GEMINI_MODEL_ID: "gemini-3.5-flash-lite" }),
    });

    const fetchMock: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("search")) {
        return new Response(
          JSON.stringify({
            query: "Gujarat Class 11 scholarship open",
            results: [{ title: "Gujarat Merit", url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl, content: "Merit open", score: 0.9 }],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          results: [{ url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl, raw_content: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText }],
        }),
        { status: 200 }
      );
    };

    const orchestrator = new CoreAgentOrchestrator({
      supabaseClient: client,
      aiGateway,
      toolGateway: createDefaultToolGateway({
        webSearch: { env: { TAVILY_API_KEY: "test" }, fetchFn: fetchMock },
        webpageReader: { env: { TAVILY_API_KEY: "test" }, fetchFn: fetchMock },
        spreadsheetGenerator: { storageFactory: () => artifactStorage },
      }),
      artifactStorage,
      resourceGovernor: new ResourceGovernor({ globalLimits: { enforceWindows: false } }),
    });

    const run = await orchestrator.startRun({
      ownerId: OWNER_ID,
      agentId,
      userRequest: "Find two verified currently open scholarships for my profile.",
    });

    let latestRun = run;
    for (let i = 0; i < 14; i += 1) {
      const res = await orchestrator.advanceRun(run.id, { ownerId: OWNER_ID });
      latestRun = res.run;
      if (
        latestRun.status === "completed" ||
        latestRun.status === "partially_completed" ||
        latestRun.status === "failed"
      ) {
        break;
      }
    }

    expect(latestRun.status).toBe("partially_completed");
    expect(store.run_events.some((e) => e.event_type === "completion_rejected")).toBe(true);
    expect(store.run_events.some((e) => e.event_type === "plan_revised")).toBe(true);
    expect(store.artifacts).toHaveLength(1);
    expect(latestRun.verification_report).toBeTruthy();
    const rep = latestRun.verification_report as { status?: string; artifacts?: Array<{ structuralValid?: boolean }> };
    expect(rep.status).toBe("partially_verified");
    expect(rep.artifacts?.[0]?.structuralValid).toBe(true);
  });

  it("Case C: refuses completed status when user requested verified open scholarships but only requires_review/unknown deadlines exist", async () => {
    const evidence: EvidenceRecord[] = [
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_6_MISSING_YEAR_DEADLINE.sourceUrl,
        FIXTURE_6_MISSING_YEAR_DEADLINE.supportingExcerpt
      ),
    ];

    const { rankedFindings } = buildVerifiedScholarshipFindings({
      extractedRecords: [FIXTURE_6_MISSING_YEAR_DEADLINE],
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      evidence,
      runId: RUN_ID,
      now: SYNTHETIC_REFERENCE_NOW,
    });

    expect(rankedFindings[0].deadline.status).toBe("unknown");

    const wbInput = buildScholarshipWorkbookInput({ findings: rankedFindings });
    const { artifact, bytes } = await makeXlsxArtifact(wbInput.sheets);

    const res = await evaluateCompletionWithVerification({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      definition: makeScholarshipDefinition(),
      taskState: makeTaskState([artifact.id]),
      steps: [makeCompletedStep("read_webpage"), makeCompletedStep("generate_spreadsheet")],
      evidence,
      artifacts: [artifact],
      artifactStorage: makeMemoryStorage(artifact, bytes),
      userRequest: "Find verified currently open scholarships for my academic profile.",
    });

    expect(res.passed).toBe(false);
    expect(res.outcome).toBe("continue");
    expect(res.report.status).toBe("partially_verified");
    expect(
      res.report.issues.some((i) => i.code === "SCHOLARSHIP_OPEN_DEADLINE_UNVERIFIED")
    ).toBe(true);
  });

  it("Case D: allows artifact structural integrity to pass while failing completion when eligibility analysis or primary source evidence is missing", async () => {
    const evidence: EvidenceRecord[] = [
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText,
        "web_search" // snippet only, no read_webpage
      ),
    ];

    const wbInput = buildScholarshipWorkbookInput({ findings: [] });
    // Overwrite shortlist to have a recommended scholarship, while leaving Eligibility Analysis blank
    const { artifact, bytes } = await makeXlsxArtifact([
      {
        name: SCHOLARSHIP_WORKBOOK_SHEETS[0],
        columns: [...wbInput.sheets[0].columns],
        rows: [
          [
            FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.name,
            "Government of Gujarat",
            FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
            FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
            "Official Government Portal",
            "2026-10-31",
            "Open (Verified)",
            "Eligible",
            85,
            "INR 12,000",
            "Snippet claim",
            "Verified Official Source (Excerpt Matched)",
          ],
        ],
      },
      {
        name: SCHOLARSHIP_WORKBOOK_SHEETS[1],
        columns: [...wbInput.sheets[1].columns],
        rows: [[FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.name, "", "", "", "", "", "", "", ""]],
      },
      {
        name: SCHOLARSHIP_WORKBOOK_SHEETS[2],
        columns: [...wbInput.sheets[2].columns],
        rows: [
          [
            FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.name,
            FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
            FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
            "Official Government Portal",
            "Not retrieved",
            "Unverified (Discovery Snippet Only)",
            "N/A",
            "Only snippet found",
          ],
        ],
      },
    ]);

    const directAdapter = await verifyScholarshipDeliverable({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      artifacts: [artifact],
      artifactStorage: makeMemoryStorage(artifact, bytes),
      evidence,
      userRequest: "Find open scholarships",
    });

    expect(directAdapter.passed).toBe(false);
    expect(
      directAdapter.issues.some((i) => i.code === "SCHOLARSHIP_MISSING_ELIGIBILITY_ANALYSIS")
    ).toBe(true);
    expect(
      directAdapter.issues.some((i) => i.code === "SCHOLARSHIP_MISSING_SOURCE_EVIDENCE")
    ).toBe(true);

    const completionRes = await evaluateCompletionWithVerification({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      definition: makeScholarshipDefinition(),
      taskState: makeTaskState([artifact.id]),
      steps: [makeCompletedStep("generate_spreadsheet")],
      evidence,
      artifacts: [artifact],
      artifactStorage: makeMemoryStorage(artifact, bytes),
      userRequest: "Find open scholarships",
    });

    // Artifact integrity passes structurally while task completion reflects unresolved requirements
    expect(completionRes.report.artifacts[0].structuralValid).toBe(true);
    expect(completionRes.passed).toBe(false);
    expect(completionRes.outcome).toBe("continue");
    expect(completionRes.report.status).toBe("partially_verified");
    expect(completionRes.report.counts.criteriaFailed).toBeGreaterThanOrEqual(1);
  });

  it("Case E: allows completion of a general research assessment when zero open scholarships are confirmed if genuine primary evidence and workbook integrity are present", async () => {
    const checkedUrl = "https://scholarships.gov.in/checked-schemes";
    const evidence: EvidenceRecord[] = [
      makeEvidenceRow(
        RUN_ID,
        checkedUrl,
        "Official state and national scholarship portal checked; Class 11 Science merit cycle currently closed or under review."
      ),
    ];

    const wbInput = buildScholarshipWorkbookInput({
      findings: [],
      zeroMatchSummaryNote:
        "No currently open scholarships confirmed after checking official portals; findings documented honestly.",
      inspectedSourcesFallback: [
        {
          url: checkedUrl,
          note: "Checked official portal; no open matches verified.",
        },
      ],
    });
    const { artifact, bytes } = await makeXlsxArtifact(wbInput.sheets);

    const res = await evaluateCompletionWithVerification({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      definition: makeScholarshipDefinition(),
      taskState: makeTaskState([artifact.id]),
      steps: [makeCompletedStep("read_webpage"), makeCompletedStep("generate_spreadsheet")],
      evidence,
      artifacts: [artifact],
      artifactStorage: makeMemoryStorage(artifact, bytes),
      userRequest:
        "Provide a general research assessment of Class 11 scholarship availability for my profile without requiring confirmed open matches.",
    });

    expect(res.passed).toBe(true);
    expect(res.outcome).toBe("completed");
    expect(res.report.status).toBe("verified");
  });
});
