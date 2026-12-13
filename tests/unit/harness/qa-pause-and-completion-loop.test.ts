import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import type { AgentDefinition } from "@/core/harness/types";
import { ResourceGovernor } from "@/core/resources/governor";
import { SCHOLARSHIP_WORKBOOK_FILENAME } from "@/core/scholarship/schemas";
import {
  buildScholarshipWorkbookInput,
  buildVerifiedScholarshipFindings,
} from "@/core/scholarship/workbook-builder";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { SCHOLARSHIP_DISCOVERY_TEMPLATE_ID } from "@/templates/scholarship-discovery/template";
import {
  clearRunCancellationFlagForOwner,
  resolveRequestedCancellationTargetForOwner,
} from "@/lib/database/runs";
import { AIGateway } from "@/providers/gateway";
import { ModelRegistry } from "@/providers/model-registry";
import { ProviderRegistry } from "@/providers/registry";
import type {
  AIModelDescriptor,
  AIProvider,
  AIResponse,
  StructuredAIRequest,
} from "@/providers/types";
import { createDefaultToolGateway } from "@/tools/index";
import type { AgentRecord } from "@/types/agent";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type {
  CheckpointRecord,
  RunEventRecord,
  RunRecord,
  RunStepRecord,
} from "@/types/run";
import {
  FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL,
  SYNTHETIC_GUJARAT_CLASS11_PROFILE,
  SYNTHETIC_REFERENCE_NOW,
} from "../../fixtures/scholarships/cases";

interface OperationJournalEntry {
  id: string;
  run_id: string;
  owner_id: string;
  step_sequence: number;
  operation_key: string;
  operation_type: string;
  status: string;
  reserved_model_attempts: number;
  reserved_tool_attempts: number;
  created_at: string;
  updated_at: string;
}

class QaInMemoryStore {
  agents: AgentRecord[] = [];
  runs: RunRecord[] = [];
  run_steps: RunStepRecord[] = [];
  run_events: RunEventRecord[] = [];
  checkpoints: CheckpointRecord[] = [];
  evidence: EvidenceRecord[] = [];
  artifacts: ArtifactRecord[] = [];
  approvals: Record<string, unknown>[] = [];
  operation_journal: OperationJournalEntry[] = [];
  storage = new Map<string, Uint8Array>();
  onBeforeCommitRunAdvance?: (run: RunRecord, args: Record<string, unknown>) => void;

  private tableRows(table: string): Record<string, unknown>[] {
    switch (table) {
      case "agents":
        return this.agents as unknown as Record<string, unknown>[];
      case "runs":
        return this.runs as unknown as Record<string, unknown>[];
      case "run_steps":
        return this.run_steps as unknown as Record<string, unknown>[];
      case "run_events":
        return this.run_events as unknown as Record<string, unknown>[];
      case "checkpoints":
        return this.checkpoints as unknown as Record<string, unknown>[];
      case "evidence":
        return this.evidence as unknown as Record<string, unknown>[];
      case "artifacts":
        return this.artifacts as unknown as Record<string, unknown>[];
      case "approvals":
        return this.approvals;
      case "operation_journal":
        return this.operation_journal as unknown as Record<string, unknown>[];
      default:
        return [];
    }
  }

  asClient(): SupabaseClient {
    const makeBuilder = (table: string) => {
      let mode: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> | null = null;
      const filters: Array<{ op: "eq" | "in"; col: string; val: unknown }> = [];
      let orderCol: string | null = null;
      let orderAsc = true;
      let limitVal: number | null = null;

      const matches = (row: Record<string, unknown>) =>
        filters.every((f) =>
          f.op === "eq"
            ? row[f.col] === f.val
            : Array.isArray(f.val) && f.val.includes(row[f.col])
        );

      const exec = async () => {
        const rows = this.tableRows(table);
        const now = new Date().toISOString();
        if (mode === "insert" && payload) {
          const row =
            table === "runs"
              ? {
                  id: crypto.randomUUID(),
                  status: "queued",
                  current_stage: "queued",
                  usage_counters: {},
                  harness_config: {},
                  harness_config_version: 1,
                  total_steps: 0,
                  total_tokens: 0,
                  total_tool_calls: 0,
                  verification_report: null,
                  cancellation_requested: false,
                  execution_lease_token: null,
                  execution_lease_expires_at: null,
                  started_at: null,
                  completed_at: null,
                  error_info: null,
                  created_at: now,
                  updated_at: now,
                  ...payload,
                }
              : {
                  id: crypto.randomUUID(),
                  checkpoint_sequence:
                    table === "checkpoints"
                      ? rows.filter((r) => r.run_id === payload?.run_id).length + 1
                      : undefined,
                  created_at: now,
                  updated_at: now,
                  ...payload,
                };
          rows.push(row);
          return { data: { ...row }, error: null };
        }
        if (mode === "update" && payload) {
          const matched: Record<string, unknown>[] = [];
          for (const row of rows) {
            if (matches(row)) {
              Object.assign(row, payload, { updated_at: new Date().toISOString() });
              matched.push({ ...row });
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
        return { data: out.map((r) => ({ ...r })), error: null };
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
            ? { data: arr[0], error: null }
            : { data: null, error: { code: "PGRST116", message: "No row" } };
        },
        async maybeSingle() {
          const res = await exec();
          const arr = Array.isArray(res.data) ? res.data : [res.data];
          return { data: arr[0] ?? null, error: null };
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
          upload: async (path: string, bytes: Uint8Array) => {
            this.storage.set(path, new Uint8Array(bytes));
            return { data: { path }, error: null };
          },
          download: async (path: string) => {
            const bytes = this.storage.get(path);
            if (!bytes) return { data: null, error: { message: "Not found" } };
            return {
              data: {
                async arrayBuffer() {
                  return bytes.buffer.slice(
                    bytes.byteOffset,
                    bytes.byteOffset + bytes.byteLength
                  );
                },
              },
              error: null,
            };
          },
        }),
      },
      rpc: async (fnName: string, args: Record<string, unknown>) => {
        if (fnName === "acquire_run_lease") {
          const run = this.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (!run) {
            return {
              data: { acquired: false, conflict_reason: "RUN_NOT_FOUND", run: null },
              error: null,
            };
          }
          const nowMs = Date.now();
          const expired =
            run.execution_lease_expires_at !== null &&
            Date.parse(run.execution_lease_expires_at) <= nowMs;
          if (run.execution_lease_token && !expired) {
            return {
              data: { acquired: false, conflict_reason: "LEASE_HELD", run: { ...run } },
              error: null,
            };
          }
          const recoveredExpiredLease = Boolean(run.execution_lease_token && expired);
          run.execution_lease_token = String(args.p_lease_token);
          run.execution_lease_expires_at = new Date(
            nowMs + Number(args.p_lease_seconds ?? 30) * 1000
          ).toISOString();
          return {
            data: {
              acquired: true,
              conflict_reason: null,
              recovered_expired_lease: recoveredExpiredLease,
              run: { ...run },
            },
            error: null,
          };
        }

        if (fnName === "request_run_cancellation") {
          const run = this.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (!run) return { data: null, error: { message: "Not found" } };
          const targetStatus = String(args.p_target_status ?? "stopped");
          const hasActiveLease =
            run.execution_lease_token !== null &&
            run.execution_lease_expires_at !== null &&
            Date.parse(run.execution_lease_expires_at) > Date.now();
          const now = new Date().toISOString();

          if (run.status === "paused" && targetStatus === "paused") {
            return { data: { ...run }, error: null };
          }
          if (run.status === "stopped" || run.status === "completed" || run.status === "failed") {
            return { data: { ...run }, error: null };
          }
          if (hasActiveLease) {
            run.cancellation_requested = true;
            run.updated_at = now;
            this.run_events.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              event_sequence: this.run_events.length + 1,
              event_type: "cancellation_requested",
              message: `Cancellation requested (${targetStatus}) while execution lease is active.`,
              metadata: { target_status: targetStatus },
              created_at: now,
            });
          } else {
            run.status = targetStatus as RunRecord["status"];
            run.cancellation_requested = false;
            run.current_stage = targetStatus === "paused" ? "evaluating" : "finalizing";
            if (targetStatus === "stopped") run.completed_at = now;
            run.updated_at = now;
            this.run_events.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              event_sequence: this.run_events.length + 1,
              event_type: targetStatus === "paused" ? "run_paused" : "run_stopped",
              message: targetStatus === "paused" ? "Run paused." : "Run stopped.",
              metadata: { target_status: targetStatus },
              created_at: now,
            });
          }
          return { data: { ...run }, error: null };
        }

        if (fnName === "reserve_operation_resources") {
          const opId = crypto.randomUUID();
          const op: OperationJournalEntry = {
            id: opId,
            run_id: String(args.p_run_id),
            owner_id: String(args.p_owner_id),
            step_sequence: Number(args.p_step_sequence ?? 0),
            operation_key: String(args.p_operation_key ?? ""),
            operation_type: String(args.p_operation_type ?? ""),
            status: "started",
            reserved_model_attempts: Number(args.p_reserve_model_attempts ?? 0),
            reserved_tool_attempts: Number(args.p_reserve_tool_attempts ?? 0),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          this.operation_journal.push(op);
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
          const op = this.operation_journal.find(
            (o) => o.id === args.p_operation_id && o.owner_id === args.p_owner_id
          );
          if (op) {
            op.status = String(args.p_status);
            op.updated_at = new Date().toISOString();
          }
          return { data: op ?? null, error: null };
        }

        if (fnName === "release_run_lease") {
          const run = this.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (run && run.execution_lease_token === args.p_lease_token) {
            run.execution_lease_token = null;
            run.execution_lease_expires_at = null;
          }
          return { data: { released: true }, error: null };
        }

        if (fnName === "commit_run_advance") {
          const run = this.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (!run || run.execution_lease_token !== args.p_lease_token) {
            return { data: { committed: false, reason: "LEASE_MISMATCH" }, error: null };
          }
          this.onBeforeCommitRunAdvance?.(run, args);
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
            this.run_steps.push({
              id: stepId,
              run_id: run.id,
              step_sequence: this.run_steps.filter((st) => st.run_id === run.id).length + 1,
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
            this.evidence.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              step_id: stepId,
              source_url: String(ev.source_url ?? ""),
              excerpt: String(ev.excerpt ?? ""),
              source_reference: (ev.source_reference as Record<string, unknown>) ?? {},
              verification_method: String(
                ev.verification_method ?? "url_fetch"
              ) as EvidenceRecord["verification_method"],
              verification_status:
                (ev.verification_status as EvidenceRecord["verification_status"]) ?? "verified",
              retrieved_at: String(ev.retrieved_at ?? now),
              metadata: (ev.metadata as Record<string, unknown>) ?? {},
            });
          }

          const events = (args.p_events as Array<Record<string, unknown>> | null) ?? [];
          for (const e of events) {
            this.run_events.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              event_sequence: this.run_events.length + 1,
              event_type: e.event_type as RunEventRecord["event_type"],
              message: String(e.message),
              metadata: (e.metadata as Record<string, unknown>) ?? {},
              created_at: now,
            });
          }

          const cp = args.p_checkpoint as Record<string, unknown> | null;
          if (cp) {
            this.checkpoints.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              checkpoint_sequence:
                this.checkpoints.filter((c) => c.run_id === run.id).length + 1,
              completed_step_index: Number(cp.completed_step_index ?? 0),
              harness_config: (cp.harness_config as Record<string, unknown>) ?? {},
              task_state: cp.task_state as Record<string, unknown>,
              created_at: now,
            } as CheckpointRecord);
          }

          return {
            data: { committed: true, step_id: stepId, run: { ...run } },
            error: null,
          };
        }
        return { data: null, error: null };
      },
    } as unknown as SupabaseClient;
  }
}

function seedCustomCourseAgent(store: QaInMemoryStore, ownerId: string): AgentDefinition {
  const agentId = crypto.randomUUID();
  const now = new Date().toISOString();
  const def: AgentDefinition = {
    id: agentId,
    ownerId,
    name: "Course Research Assistant",
    description: "Compares free beginner JavaScript courses",
    instructions: "Search and retrieve course pages, then build a comparison Excel workbook.",
    knowledgeContext: {},
    modelConfig: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
    enabledTools: ["web_search", "read_webpage", "generate_spreadsheet"],
    enabledSkills: ["web_research", "spreadsheet_generation"],
    outputFormat: { type: "spreadsheet" },
    successCriteria: ["At least two courses verified with spreadsheet workbook"],
    permissions: { allowDestructiveActions: false },
    resourceConfig: {
      maxSteps: 12,
      maxSearches: 4,
      maxWebpageReads: 4,
      maxToolExecutionMs: 30_000,
      maxModelCalls: 14,
    },
    templateId: null,
    definitionVersion: 1,
  };
  store.agents.push({
    id: agentId,
    owner_id: ownerId,
    name: def.name,
    description: def.description,
    instructions: def.instructions,
    knowledge_context: {},
    model_config: { ...def.modelConfig } as Record<string, unknown>,
    enabled_tools: def.enabledTools,
    enabled_skills: def.enabledSkills,
    output_format: { ...def.outputFormat } as Record<string, unknown>,
    success_criteria: def.successCriteria,
    permissions: { ...def.permissions } as Record<string, unknown>,
    resource_config: { ...def.resourceConfig } as Record<string, unknown>,
    template_id: null,
    definition_version: 1,
    created_at: now,
    updated_at: now,
  });
  return def;
}

describe("QA-01 Pause/Resume Settlement & QA-04 Bounded Completion Loop Regressions", () => {
  const OWNER_ID = "22222222-2222-4222-8222-222222222222";

  it("QA-01: settles pause requested during active web_search after step 1 commits, survives reload/reconcile, and resumes cleanly to completion", async () => {
    const store = new QaInMemoryStore();
    const client = store.asClient();
    const artifactStorage = new PrivateArtifactStorageService(client);
    const agent = seedCustomCourseAgent(store, OWNER_ID);

    let decisionSeq = 0;
    const aiGateway = new AIGateway({
      providerRegistry: new ProviderRegistry().register({
        id: "gemini",
        async generateText() {
          return {
            provider: "gemini",
            modelId: "gemini-3.5-flash-lite",
            data: "ok",
            finishReason: "stop",
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
            durationMs: 5,
            requestId: "r",
            attemptCount: 1,
          } as AIResponse<string>;
        },
        async generateStructured<T>(req: StructuredAIRequest<T>): Promise<AIResponse<T>> {
          let payload: unknown;
          if (req.schemaName === "task_analysis") {
            payload = {
              objective: "Compare 2 free beginner JavaScript courses",
              requiredOutcome: "XLSX workbook",
              relevantContextSummary: "Custom Course Assistant",
              missingInformation: [],
              applicableTools: ["web_search", "read_webpage", "generate_spreadsheet"],
              expectedDeliverable: "spreadsheet",
              derivedSuccessCriteria: ["Verified Excel workbook"],
            };
          } else if (req.schemaName === "execution_plan") {
            payload = {
              objective: "Compare 2 JS courses",
              steps: [
                { id: "s1", title: "Search JS courses", expectedTools: ["web_search"] },
                { id: "s2", title: "Read course page", expectedTools: ["read_webpage"] },
                { id: "s3", title: "Build Excel comparison", expectedTools: ["generate_spreadsheet"] },
              ],
            };
          } else {
            decisionSeq += 1;
            if (decisionSeq === 1) {
              payload = {
                type: "call_tool",
                toolName: "web_search",
                arguments: { query: "free beginner javascript courses", maxResults: 3 },
                summary: "Search for JS courses",
              };
            } else if (decisionSeq === 2) {
              payload = {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: { url: "https://javascript.info/" },
                summary: "Read javascript.info guide",
              };
            } else if (decisionSeq === 3) {
              payload = {
                type: "call_tool",
                toolName: "generate_spreadsheet",
                arguments: {
                  filename: "js-courses.xlsx",
                  sheets: [
                    {
                      name: "Courses",
                      columns: ["Course", "Source URL", "Cost", "Level", "Pacing"],
                      rows: [["The Modern JavaScript Tutorial", "https://javascript.info/", "Free", "Beginner", "Self-paced"], ["JavaScript Practice Lab", "https://javascript.info/", "Free", "Beginner", "Self-paced"]],
                    },
                  ],
                },
                summary: "Generate JS comparison XLSX",
              };
            } else {
              payload = {
                type: "finish",
                summary: "Completed course comparison workbook.",
              };
            }
          }
          return {
            provider: "gemini",
            modelId: "gemini-3.5-flash-lite",
            data: req.schema.parse(payload),
            finishReason: "stop",
            usage: { inputTokens: 30, outputTokens: 20, totalTokens: 50 },
            durationMs: 5,
            requestId: "d",
            attemptCount: 1,
          };
        },
        async listModels(): Promise<AIModelDescriptor[]> {
          return [];
        },
      } satisfies AIProvider),
      modelRegistry: new ModelRegistry({
        GEMINI_API_KEY: "test",
        GEMINI_MODEL_ID: "gemini-3.5-flash-lite",
      }),
    });

    let searchStartedResolve!: () => void;
    const searchStarted = new Promise<void>((res) => {
      searchStartedResolve = res;
    });
    let allowSearchFinishResolve!: () => void;
    const allowSearchFinish = new Promise<void>((res) => {
      allowSearchFinishResolve = res;
    });

    const fetchMock: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("search")) {
        searchStartedResolve();
        await allowSearchFinish;
        return new Response(
          JSON.stringify({
            query: "free beginner javascript courses",
            results: [
              {
                title: "The Modern JavaScript Tutorial",
                url: "https://javascript.info/",
                content: "Free beginner JavaScript guide.",
                score: 0.9,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              url: "https://javascript.info/",
              raw_content: "The Modern JavaScript Tutorial is free, beginner friendly and self-paced.\n\nJavaScript Practice Lab is free, beginner friendly and self-paced.",
            },
          ],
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

    const startedRun = await orchestrator.startRun({
      ownerId: OWNER_ID,
      agentId: agent.id,
      userRequest: "Find and compare free beginner JavaScript courses",
    });

    // Advance plan first
    await orchestrator.advanceRun(startedRun.id, { ownerId: OWNER_ID });

    // Start web_search step and request Pause while search is actively running in-flight
    const advancePromise = orchestrator.advanceRun(startedRun.id, { ownerId: OWNER_ID });
    await searchStarted;

    const pauseRequested = await orchestrator.requestPause(startedRun.id, OWNER_ID);
    expect(pauseRequested.cancellation_requested).toBe(true);
    expect(
      await resolveRequestedCancellationTargetForOwner(client, OWNER_ID, startedRun.id, "stopped")
    ).toBe("paused");

    allowSearchFinishResolve();
    const afterSearchAdvance = await advancePromise;

    // Step 1 committed cleanly AND run settled to paused with cancellation_requested cleared!
    expect(afterSearchAdvance.run.status).toBe("paused");
    expect(afterSearchAdvance.run.cancellation_requested).toBe(false);
    expect(store.run_steps.filter((s) => s.run_id === startedRun.id)).toHaveLength(1);
    expect(store.evidence.filter((e) => e.run_id === startedRun.id).length).toBeGreaterThanOrEqual(1);
    const savedTokensAfterStep1 = afterSearchAdvance.run.total_tokens;

    // Repeated Pause is harmless & idempotent
    const secondPause = await orchestrator.requestPause(startedRun.id, OWNER_ID);
    expect(secondPause.status).toBe("paused");
    expect(secondPause.cancellation_requested).toBe(false);

    // Resume from checkpoint without losing prior work
    const resumedAdvance = await orchestrator.resumeRun(startedRun.id, {
      ownerId: OWNER_ID,
    });
    expect(resumedAdvance.run.status).not.toBe("paused");

    let finalRun = resumedAdvance.run;
    for (let i = 0; i < 6; i += 1) {
      if (finalRun.status === "completed" || finalRun.status === "partially_completed") {
        break;
      }
      const stepRes = await orchestrator.advanceRun(startedRun.id, { ownerId: OWNER_ID });
      finalRun = stepRes.run;
    }

    expect(finalRun.status, JSON.stringify(finalRun.verification_report)).toBe("completed");
    expect(finalRun.total_tokens).toBeGreaterThanOrEqual(savedTokensAfterStep1);
    expect(store.run_steps.filter((s) => s.run_id === startedRun.id)).toHaveLength(3);
    expect(store.artifacts.some((a) => a.file_name === "js-courses.xlsx")).toBe(true);
  });

  it("QA-01: settles concurrent pause-after-precommit race and reconciles expired-lease pending pause without falsifying unknown ops", async () => {
    const store = new QaInMemoryStore();
    const client = store.asClient();
    const artifactStorage = new PrivateArtifactStorageService(client);
    const agent = seedCustomCourseAgent(store, OWNER_ID);

    const orchestrator = new CoreAgentOrchestrator({
      supabaseClient: client,
      aiGateway: new AIGateway({
        providerRegistry: new ProviderRegistry().register({
          id: "gemini",
          async generateText() {
            return { provider: "gemini", modelId: "gemini-3.5-flash-lite", data: "ok", finishReason: "stop", usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 }, durationMs: 2, requestId: "t", attemptCount: 1 } as AIResponse<string>;
          },
          async generateStructured<T>(req: StructuredAIRequest<T>): Promise<AIResponse<T>> {
            const payload =
              req.schemaName === "task_analysis"
                ? {
                    objective: "Course research",
                    requiredOutcome: "XLSX",
                    relevantContextSummary: "None",
                    missingInformation: [],
                    applicableTools: ["web_search"],
                    expectedDeliverable: "spreadsheet",
                    derivedSuccessCriteria: ["Workbook"],
                  }
                : {
                    objective: "Course research",
                    steps: [{ id: "s1", title: "Search", expectedTools: ["web_search"] }],
                  };
            return {
              provider: "gemini",
              modelId: "gemini-3.5-flash-lite",
              data: req.schema.parse(payload),
              finishReason: "stop",
              usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 },
              durationMs: 2,
              requestId: "t",
              attemptCount: 1,
            };
          },
          async listModels(): Promise<AIModelDescriptor[]> {
            return [];
          },
        } satisfies AIProvider),
        modelRegistry: new ModelRegistry({ GEMINI_API_KEY: "test", GEMINI_MODEL_ID: "gemini-3.5-flash-lite" }),
      }),
      toolGateway: createDefaultToolGateway({
        webSearch: { env: { TAVILY_API_KEY: "test" } },
        webpageReader: { env: { TAVILY_API_KEY: "test" } },
        spreadsheetGenerator: { storageFactory: () => artifactStorage },
      }),
      artifactStorage,
      resourceGovernor: new ResourceGovernor({ globalLimits: { enforceWindows: false } }),
    });

    // Part A: Race where request_run_cancellation fires right as plan_created commits with p_next_status = 'running'
    const raceRun = await orchestrator.startRun({
      ownerId: OWNER_ID,
      agentId: agent.id,
      userRequest: "Race test pause",
    });

    let injectedRace = false;
    store.onBeforeCommitRunAdvance = (r) => {
      if (!injectedRace && r.id === raceRun.id) {
        injectedRace = true;
        r.cancellation_requested = true;
        store.run_events.push({
          id: crypto.randomUUID(),
          run_id: r.id,
          event_sequence: store.run_events.length + 1,
          event_type: "cancellation_requested",
          message: "Pause race right before commit",
          metadata: { target_status: "paused" },
          created_at: new Date().toISOString(),
        });
      }
    };

    const raceRes = await orchestrator.advanceRun(raceRun.id, { ownerId: OWNER_ID });
    expect(raceRes.outcome).toBe("paused");
    expect(raceRes.run.status).toBe("paused");
    expect(raceRes.run.cancellation_requested).toBe(false);
    store.onBeforeCommitRunAdvance = undefined;

    // Part B: Expired lease with stale cancellation_requested=true and unconfirmed 'started' op journal entry
    const stuckRunId = crypto.randomUUID();
    const expiredAt = new Date(Date.now() - 60_000).toISOString();
    const now = new Date().toISOString();
    store.runs.push({
      id: stuckRunId,
      owner_id: OWNER_ID,
      agent_id: agent.id,
      agent_definition_snapshot: store.agents[0] as unknown as Record<string, unknown>,
      user_request: "Expired lease pause recovery",
      status: "running",
      current_stage: "executing",
      usage_counters: { stepsExecuted: 1, modelCalls: 2, toolCalls: 1, logicalToolCalls: 1, searchCalls: 1, webpageReads: 0, totalTokens: 500, estimatedCostUsd: 0.001, replans: 0, retries: 0 },
      execution_budgets: {},
      harness_config: {},
      harness_config_version: 1,
      total_steps: 1,
      total_tokens: 500,
      total_tool_calls: 1,
      verification_report: null,
      cancellation_requested: true,
      execution_lease_token: "stale-lease-token",
      execution_lease_expires_at: expiredAt,
      started_at: now,
      completed_at: null,
      error_info: null,
      created_at: now,
      updated_at: now,
    });
    store.checkpoints.push({
      id: crypto.randomUUID(),
      run_id: stuckRunId,
      checkpoint_sequence: 1,
      completed_step_index: 1,
      execution_state: "running",
      harness_config: {},
      task_state: {
        analysis: null,
        plan: { objective: "Expired test", steps: [{ id: "s1", title: "Step 1", expectedTools: ["web_search"] }] },
        observations: [{ stepSequence: 1, actionName: "web_search", status: "completed", summary: "Search done." }],
        userInputs: [],
        pendingQuestion: null,
        pendingApproval: null,
        generatedArtifactIds: [],
        rejectedApprovalHashes: [],
        lastCompletionRejectionReason: null,
      },
      created_at: now,
    } as CheckpointRecord);
    store.run_events.push({
      id: crypto.randomUUID(),
      run_id: stuckRunId,
      event_sequence: 1,
      event_type: "cancellation_requested",
      message: "Pause requested",
      metadata: { target_status: "paused" },
      created_at: now,
    });
    const opId = crypto.randomUUID();
    store.operation_journal.push({
      id: opId,
      run_id: stuckRunId,
      owner_id: OWNER_ID,
      step_sequence: 2,
      operation_key: "op-unknown-tool",
      operation_type: "tool:web_search",
      status: "started",
      reserved_model_attempts: 0,
      reserved_tool_attempts: 1,
      created_at: now,
      updated_at: now,
    });

    const settled = await orchestrator.reconcileStaleCancellationIfLeaseExpired(
      stuckRunId,
      OWNER_ID
    );
    expect(settled?.status).toBe("paused");
    expect(settled?.cancellation_requested).toBe(false);
    // Unconfirmed external op must NOT be marked "completed"
    const reconciledOp = store.operation_journal.find((o) => o.id === opId);
    expect(reconciledOp?.status).toBe("outcome_unknown");
    await clearRunCancellationFlagForOwner(client, OWNER_ID, stuckRunId);
  });

  it("QA-04: stops repeated unchanged finish proposals after at most 1 replan and finalizes partially_completed instead of 5-cycle spin", async () => {
    const store = new QaInMemoryStore();
    const client = store.asClient();
    const artifactStorage = new PrivateArtifactStorageService(client);
    const agent = seedCustomCourseAgent(store, OWNER_ID);
    agent.templateId = SCHOLARSHIP_DISCOVERY_TEMPLATE_ID;
    agent.enabledTools = ["web_search", "read_webpage", "generate_spreadsheet"];
    store.agents[0].template_id = SCHOLARSHIP_DISCOVERY_TEMPLATE_ID;
    store.agents[0].knowledge_context = { studentProfile: SYNTHETIC_GUJARAT_CLASS11_PROFILE };
    store.agents[0].success_criteria = [];

    let decisionSeq = 0;
    let replanCount = 0;
    let modelDecisionCalls = 0;
    const aiGateway = new AIGateway({
      providerRegistry: new ProviderRegistry().register({
        id: "gemini",
        async generateText() {
          return { provider: "gemini", modelId: "gemini-3.5-flash-lite", data: "ok", finishReason: "stop", usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 }, durationMs: 2, requestId: "t", attemptCount: 1 } as AIResponse<string>;
        },
        async generateStructured<T>(req: StructuredAIRequest<T>): Promise<AIResponse<T>> {
          if (req.schemaName === "revised_execution_plan") {
            replanCount += 1;
          }
          let payload: unknown;
          if (req.schemaName === "task_analysis") {
            payload = {
              objective: "Find two verified currently open scholarships",
              requiredOutcome: "Scholarship Excel workbook",
              relevantContextSummary: "Class 11 Gujarat",
              missingInformation: [],
              applicableTools: ["web_search", "read_webpage", "generate_spreadsheet"],
              expectedDeliverable: "spreadsheet",
              derivedSuccessCriteria: ["Find two verified currently open scholarships"],
            };
          } else if (
            req.schemaName === "execution_plan" ||
            req.schemaName === "revised_execution_plan"
          ) {
            payload = {
              objective: "Find two verified open scholarships",
              steps: [
                { id: "s1", title: "Search portals", expectedTools: ["web_search"] },
                { id: "s2", title: "Read portal", expectedTools: ["read_webpage"] },
                { id: "s3", title: "Build workbook", expectedTools: ["generate_spreadsheet"] },
              ],
            };
          } else {
            modelDecisionCalls += 1;
            decisionSeq += 1;
            if (decisionSeq === 1) {
              payload = {
                type: "call_tool",
                toolName: "web_search",
                arguments: { query: "gujarat scholarship", maxResults: 2 },
                summary: "Search Gujarat portal",
              };
            } else if (decisionSeq === 2) {
              payload = {
                type: "call_tool",
                toolName: "read_webpage",
                arguments: { url: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl },
                summary: "Read official Gujarat page",
              };
            } else if (decisionSeq === 3) {
              const curRun = store.runs[0].id;
              const findings = buildVerifiedScholarshipFindings({
                extractedRecords: [FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record],
                profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
                evidence: store.evidence.filter((e) => e.run_id === curRun),
                runId: curRun,
                now: SYNTHETIC_REFERENCE_NOW,
              });
              payload = {
                type: "call_tool",
                toolName: "generate_spreadsheet",
                arguments: { ...buildScholarshipWorkbookInput({ findings: findings.rankedFindings }), scholarshipRecords: [FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record] },
                summary: "Build 1-match scholarship workbook",
              };
            } else {
              // Model keeps proposing finish with unchanged evidence & artifact
              payload = {
                type: "finish",
                summary: "Generated spreadsheet with available evidence.",
              };
            }
          }
          return {
            provider: "gemini",
            modelId: "gemini-3.5-flash-lite",
            data: req.schema.parse(payload),
            finishReason: "stop",
            usage: { inputTokens: 30, outputTokens: 15, totalTokens: 45 },
            durationMs: 2,
            requestId: "r",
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
            query: "gujarat scholarship",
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
      agentId: agent.id,
      userRequest: "Find two verified currently open scholarships for Class 11 Gujarat.",
    });

    let latest = run;
    for (let i = 0; i < 12; i += 1) {
      const res = await orchestrator.advanceRun(run.id, { ownerId: OWNER_ID });
      latest = res.run;
      if (latest.status === "completed" || latest.status === "partially_completed" || latest.status === "failed") {
        break;
      }
    }

    expect(latest.status).toBe("partially_completed");
    // Unchanged-evidence guard: at most 1 replan & at most 3 completion checks instead of 5+ wasted cycles
    expect(replanCount).toBeLessThanOrEqual(1);
    expect(store.run_events.filter((event) => event.run_id === run.id && event.event_type === "plan_revised")).toHaveLength(1);
    const completionRejectedCount = store.run_events.filter(
      (e) => e.run_id === run.id && e.event_type === "completion_rejected"
    ).length;
    expect(completionRejectedCount).toBe(2);
    expect(modelDecisionCalls).toBe(5);
    expect(latest.usage_counters.modelCalls).toBe(7);
    expect(store.run_steps.filter((step) => step.run_id === run.id && step.status === "completed")).toHaveLength(3);
    console.info("[round2-completion-metrics]", JSON.stringify({ completionRejectedCount, replanCount, modelDecisionCalls, toolCalls: latest.total_tool_calls, modelCalls: latest.usage_counters.modelCalls }));
    expect(store.artifacts.some((a) => a.file_name === SCHOLARSHIP_WORKBOOK_FILENAME)).toBe(true);
    expect(latest.verification_report).not.toBeNull();
  });
});
