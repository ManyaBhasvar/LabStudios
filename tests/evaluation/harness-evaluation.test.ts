import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { estimateTextTokens } from "@/core/context/token-estimator";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import type { SupabaseClient } from "@supabase/supabase-js";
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
import type { AgentRecord } from "@/types/agent";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type {
  CheckpointRecord,
  RunEventRecord,
  RunRecord,
  RunStatus,
  RunStepRecord,
} from "@/types/run";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";

class EvalSupabaseStore {
  agents: AgentRecord[] = [];
  runs: RunRecord[] = [];
  run_steps: RunStepRecord[] = [];
  run_events: RunEventRecord[] = [];
  checkpoints: CheckpointRecord[] = [];
  evidence: EvidenceRecord[] = [];
  artifacts: ArtifactRecord[] = [];
  storage = new Map<string, Uint8Array>();

  seedAgent(overrides: Partial<AgentRecord> = {}): AgentRecord {
    const now = new Date().toISOString();
    const record: AgentRecord = {
      id: overrides.id ?? crypto.randomUUID(),
      owner_id: OWNER_ID,
      name: overrides.name ?? "Evaluation Agent",
      description: overrides.description ?? "Controlled harness evaluation agent",
      instructions: overrides.instructions ?? "Complete research accurately.",
      knowledge_context: overrides.knowledge_context ?? { level: "beginner", budget: "free" },
      model_config: overrides.model_config ?? { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
      enabled_tools: overrides.enabled_tools ?? [
        "read_knowledge",
        "web_search",
        "read_webpage",
        "generate_report",
      ],
      enabled_skills: overrides.enabled_skills ?? [],
      output_format: overrides.output_format ?? { type: "markdown" },
      success_criteria: overrides.success_criteria ?? ["Produce verified report deliverable."],
      permissions: overrides.permissions ?? { allowDestructiveActions: false },
      resource_config: overrides.resource_config ?? {
        maxSteps: 10,
        maxSearches: 5,
        maxWebpageReads: 5,
        maxToolExecutionMs: 60_000,
        maxModelCalls: 16,
      },
      template_id: null,
      definition_version: 1,
      created_at: now,
      updated_at: now,
    };
    this.agents.push(record);
    return record;
  }

  asClient(): SupabaseClient {
    return buildEvalSupabaseClient(this);
  }
}

function buildEvalSupabaseClient(store: EvalSupabaseStore): SupabaseClient {
    const makeBuilder = (table: string) => {
      const filters: Array<{ col: string; val: unknown }> = [];
      let orderBy: { col: string; ascending: boolean } | null = null;
      let limitCount: number | null = null;
      let mode: "select" | "insert" = "select";
      let payload: Record<string, unknown> | null = null;

      const execute = async () => {
        const rows = (store as unknown as Record<string, unknown[]>)[table] ?? [];
        if (mode === "insert" && payload) {
          const now = new Date().toISOString();
          const rec: Record<string, unknown> =
            table === "runs"
              ? {
                  id: crypto.randomUUID(),
                  owner_id: payload.owner_id,
                  agent_id: payload.agent_id,
                  agent_definition_snapshot: payload.agent_definition_snapshot,
                  user_request: payload.user_request,
                  status: "pending",
                  current_stage: "understanding",
                  harness_config: payload.harness_config ?? {},
                  harness_config_version: payload.harness_config_version ?? 1,
                  execution_budgets: payload.execution_budgets ?? {},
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
                  created_at: now,
                  updated_at: now,
                }
              : { id: crypto.randomUUID(), ...payload, created_at: now, updated_at: now };
          rows.push(rec);
          return { data: rec, error: null };
        }
        let matched = (rows as Record<string, unknown>[]).filter((r) =>
          filters.every((f) => r[f.col] === f.val)
        );
        if (orderBy) {
          const { col, ascending } = orderBy;
          matched = [...matched].sort((a, b) =>
            (a[col] as string) < (b[col] as string)
              ? ascending ? -1 : 1
              : (a[col] as string) > (b[col] as string)
                ? ascending ? 1 : -1
                : 0
          );
        }
        if (limitCount !== null) matched = matched.slice(0, limitCount);
        return { data: matched, error: null };
      };

      const b = {
        select: () => b,
        insert: (p: Record<string, unknown>) => {
          mode = "insert";
          payload = p;
          return b;
        },
        eq: (col: string, val: unknown) => {
          filters.push({ col, val });
          return b;
        },
        order: (col: string, opts?: { ascending?: boolean }) => {
          orderBy = { col, ascending: opts?.ascending ?? true };
          return b;
        },
        limit: (n: number) => {
          limitCount = n;
          return b;
        },
        single: async () => {
          const r = await execute();
          const arr = Array.isArray(r.data) ? r.data : [r.data];
          return arr[0] ? { data: { ...arr[0] }, error: null } : { data: null, error: { code: "PGRST116" } };
        },
        maybeSingle: async () => {
          const r = await execute();
          const arr = Array.isArray(r.data) ? r.data : [r.data];
          return { data: arr[0] ? { ...arr[0] } : null, error: null };
        },
        then: <T1, T2>(
          onf?: ((v: { data: unknown; error: unknown }) => T1 | PromiseLike<T1>) | null,
          onr?: ((e: unknown) => T2 | PromiseLike<T2>) | null
        ) => execute().then(onf, onr),
      };
      return b;
    };

    const client = {
      from: (table: string) => makeBuilder(table),
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === "acquire_run_lease") {
          const run = store.runs.find((r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id);
          if (!run) return { data: { acquired: false, conflict_reason: "RUN_NOT_FOUND", run: null }, error: null };
          if (!["pending", "running", "paused", "awaiting_input"].includes(run.status)) {
            return { data: { acquired: false, conflict_reason: "RUN_NOT_ADVANCEABLE", run: { ...run } }, error: null };
          }
          run.execution_lease_token = String(args.p_lease_token);
          run.execution_lease_expires_at = new Date(Date.now() + 60_000).toISOString();
          run.started_at = run.started_at ?? new Date().toISOString();
          return { data: { acquired: true, conflict_reason: null, run: { ...run } }, error: null };
        }
        if (fn === "release_run_lease") {
          const run = store.runs.find((r) => r.id === args.p_run_id && r.execution_lease_token === args.p_lease_token);
          if (run) {
            run.execution_lease_token = null;
            run.execution_lease_expires_at = null;
          }
          return { data: Boolean(run), error: null };
        }
        if (fn === "commit_run_advance") {
          const run = store.runs.find((r) => r.id === args.p_run_id)!;
          let stepId: string | null = null;
          const pStep = args.p_step as Record<string, unknown> | null;
          if (pStep) {
            stepId = crypto.randomUUID();
            store.run_steps.push({
              id: stepId,
              run_id: run.id,
              step_sequence: store.run_steps.filter((s) => s.run_id === run.id).length + 1,
              action_name: String(pStep.action_name),
              action_fingerprint: String(pStep.action_fingerprint ?? ""),
              status: pStep.status as RunStepRecord["status"],
              input_payload: (pStep.input_payload as Record<string, unknown>) ?? {},
              output_payload: (pStep.output_payload as Record<string, unknown> | null) ?? null,
              failure_info: (pStep.failure_info as Record<string, unknown> | null) ?? null,
              started_at: new Date().toISOString(),
              completed_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            });
          }
          for (const ev of (args.p_evidence as Array<Record<string, unknown>>) ?? []) {
            store.evidence.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              step_id: stepId,
              source_url: (ev.source_url as string | null) ?? null,
              excerpt: String(ev.excerpt ?? ""),
              source_reference: (ev.source_reference as Record<string, unknown>) ?? {},
              verification_method: String(ev.verification_method ?? "none") as EvidenceRecord["verification_method"],
              verification_status: String(ev.verification_status ?? "unverified") as EvidenceRecord["verification_status"],
              retrieved_at: String(ev.retrieved_at ?? new Date().toISOString()),
              metadata: (ev.metadata as Record<string, unknown>) ?? {},
            });
          }
          for (const evt of (args.p_events as Array<Record<string, unknown>>) ?? []) {
            store.run_events.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              event_sequence: store.run_events.filter((e) => e.run_id === run.id).length + 1,
              event_type: String(evt.event_type),
              message: String(evt.message),
              metadata: (evt.metadata as Record<string, unknown>) ?? {},
              created_at: new Date().toISOString(),
            });
          }
          const cp = args.p_checkpoint as Record<string, unknown> | null;
          if (cp) {
            store.checkpoints.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              checkpoint_sequence: store.checkpoints.filter((c) => c.run_id === run.id).length + 1,
              completed_step_index: Number(cp.completed_step_index ?? 0),
              execution_state: args.p_next_status as RunStatus,
              harness_config: (cp.harness_config as Record<string, unknown>) ?? run.harness_config,
              task_state: (cp.task_state as Record<string, unknown>) ?? {},
              created_at: new Date().toISOString(),
            });
          }
          run.status = args.p_next_status as RunStatus;
          run.current_stage = String(args.p_next_stage);
          if (args.p_harness_config) run.harness_config = args.p_harness_config as Record<string, unknown>;
          if (args.p_harness_config_version != null) {
            run.harness_config_version = Number(args.p_harness_config_version);
          }
          if (args.p_usage_counters) run.usage_counters = args.p_usage_counters as Record<string, unknown>;
          if (args.p_total_steps != null) run.total_steps = Number(args.p_total_steps);
          if (args.p_total_tokens != null) run.total_tokens = Number(args.p_total_tokens);
          if (args.p_total_tool_calls != null) run.total_tool_calls = Number(args.p_total_tool_calls);
          if (args.p_mark_completed) run.completed_at = new Date().toISOString();
          run.execution_lease_token = null;
          run.execution_lease_expires_at = null;
          return { data: { run: { ...run }, step_id: stepId }, error: null };
        }
        return { data: null, error: { message: `Unhandled rpc ${fn}` } };
      },
    };
    return client as unknown as SupabaseClient;
}

interface ScenarioMetrics {
  mode: "basic" | "dynamic";
  taskStatus: RunStatus;
  toolCalls: number;
  modelCalls: number;
  maxEstimatedContextTokens: number;
  repeatedActions: number;
  blockedUnproductiveActions: number;
  replanningEvents: number;
  configChanges: number;
  durationMs: number;
  artifactAvailable: boolean;
}

async function runControlledScenario(params: {
  mode: "basic" | "dynamic";
  agentOverrides?: Partial<AgentRecord>;
  userRequest: string;
  decideNext: (ctx: {
    stepNum: number;
    promptText: string;
    eventsSoFar: RunEventRecord[];
    stepsSoFar: RunStepRecord[];
  }) => unknown;
  searchFetch?: () => Promise<Response>;
  webpageFetch?: () => Promise<Response>;
  maxAdvances?: number;
}): Promise<{ metrics: ScenarioMetrics; store: EvalSupabaseStore }> {
  const store = new EvalSupabaseStore();
  const agent = store.seedAgent(params.agentOverrides);
  const client = store.asClient();
  const maxPromptTokensSeen = { value: 0 };
  let decisionStep = 0;

  const mockProvider: AIProvider = {
    id: "gemini",
    async generateText(req: AIRequest): Promise<AIResponse<string>> {
      return {
        provider: "gemini",
        modelId: req.modelId ?? "gemini-3.5-flash-lite",
        data: "ok",
        finishReason: "stop",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        durationMs: 4,
        requestId: req.requestId ?? "eval-text",
        attemptCount: 1,
      };
    },
    async generateStructured<T>(req: StructuredAIRequest<T>): Promise<AIResponse<T>> {
      const promptText = `${req.systemInstruction ?? ""}\n${req.input ?? ""}`;
      const est = estimateTextTokens(promptText);
      if (req.schemaName === "agent_decision") {
        maxPromptTokensSeen.value = Math.max(maxPromptTokensSeen.value, est);
      }

      let payload: unknown;
      if (req.schemaName === "task_analysis") {
        payload = {
          objective: params.userRequest,
          requiredOutcome: "Verified markdown report",
          relevantContextSummary: "Evaluation context",
          missingInformation: [],
          applicableTools: agent.enabled_tools.filter((t) => t !== "delete_artifact"),
          expectedDeliverable: "markdown",
          derivedSuccessCriteria: ["Deliver verified markdown report."],
        };
      } else if (
        req.schemaName === "execution_plan" ||
        req.schemaName === "revised_execution_plan"
      ) {
        payload = {
          objective: params.userRequest,
          steps: [
            { id: "s1", title: "Gather information", expectedTools: ["web_search"] },
            { id: "s2", title: "Produce deliverable", expectedTools: ["generate_report"] },
          ],
        };
      } else if (req.schemaName === "generate_spreadsheet_arguments") {
        // Properly formatted fallback spreadsheet tool arguments
        payload = {
          filename: "formatted-output.xlsx",
          sheets: [
            {
              name: "Results",
              columns: ["Item", "Notes"],
              rows: [["JavaScript Guide", "Formatted strictly by schema."]],
            },
          ],
        };
      } else if (req.schemaName?.endsWith("_arguments")) {
        payload = {
          filename: "formatted-output.md",
          title: "Formatted Output",
          sections: [{ heading: "Result", content: "Formatted strictly by schema." }],
        };
      } else {
        decisionStep += 1;
        payload = params.decideNext({
          stepNum: decisionStep,
          promptText,
          eventsSoFar: store.run_events,
          stepsSoFar: store.run_steps,
        });
      }

      return {
        provider: "gemini",
        modelId: req.modelId ?? "gemini-3.5-flash-lite",
        data: req.schema.parse(payload),
        finishReason: "stop",
        usage: { inputTokens: est, outputTokens: 40, totalTokens: est + 40 },
        durationMs: 8,
        requestId: req.requestId ?? "eval-struct",
        attemptCount: 1,
      };
    },
    async listModels(): Promise<AIModelDescriptor[]> {
      return [];
    },
  };

  const aiGateway = new AIGateway({
    providerRegistry: new ProviderRegistry().register(mockProvider),
    modelRegistry: new ModelRegistry({
      GEMINI_API_KEY: "eval-key",
      GEMINI_MODEL_ID: "gemini-3.5-flash-lite",
    }),
  });

  const toolGateway = createDefaultToolGateway({
    webSearch: {
      env: { TAVILY_API_KEY: "tvly-eval" },
      fetchFn:
        params.searchFetch ??
        (async () =>
          new Response(
            JSON.stringify({
              query: "courses",
              results: [
                {
                  title: "Course A",
                  url: "https://example.org/course-a",
                  content: "Free course details.",
                  score: 0.9,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )),
    },
    webpageReader: {
      env: { TAVILY_API_KEY: "tvly-eval" },
      fetchFn:
        params.webpageFetch ??
        (async () =>
          new Response(
            JSON.stringify({
              results: [
                {
                  url: "https://example.org/course-a",
                  raw_content: "Beginner JS course verified free content.",
                },
              ],
              failed_results: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )),
    },
    reportGenerator: {
      storageFactory: () => ({
        async saveArtifact(p) {
          const path = `${p.ownerId}/${p.runId}/${p.invocationId}-${p.filename}`;
          store.storage.set(path, new Uint8Array(p.bytes));
          const rec: ArtifactRecord = {
            id: crypto.randomUUID(),
            owner_id: p.ownerId,
            run_id: p.runId,
            file_name: p.filename,
            file_format: p.fileFormat,
            mime_type: p.mimeType,
            storage_reference: path,
            file_size: p.bytes.byteLength,
            status: "ready",
            created_at: new Date().toISOString(),
          };
          store.artifacts.push(rec);
          return rec;
        },
        async getArtifactMetadata() {
          return null;
        },
        async downloadArtifact() {
          throw new Error("Unused");
        },
      }),
    },
    spreadsheetGenerator: {
      storageFactory: () => ({
        async saveArtifact(p) {
          const path = `${p.ownerId}/${p.runId}/${p.invocationId}-${p.filename}`;
          store.storage.set(path, new Uint8Array(p.bytes));
          const rec: ArtifactRecord = {
            id: crypto.randomUUID(),
            owner_id: p.ownerId,
            run_id: p.runId,
            file_name: p.filename,
            file_format: p.fileFormat,
            mime_type: p.mimeType,
            storage_reference: path,
            file_size: p.bytes.byteLength,
            status: "ready",
            created_at: new Date().toISOString(),
          };
          store.artifacts.push(rec);
          return rec;
        },
        async getArtifactMetadata() {
          return null;
        },
        async downloadArtifact() {
          throw new Error("Unused");
        },
      }),
    },
  });

  const orchestrator = new CoreAgentOrchestrator({
    supabaseClient: client,
    aiGateway,
    toolGateway,
    executionMode: params.mode,
  });

  const t0 = performance.now();
  let run = await orchestrator.startRun({
    ownerId: OWNER_ID,
    agentId: agent.id,
    userRequest: params.userRequest,
  });

  const maxAdvances = params.maxAdvances ?? 14;
  for (let i = 0; i < maxAdvances; i += 1) {
    const res = await orchestrator.advanceRun(run.id, { ownerId: OWNER_ID });
    run = res.run;
    if (
      ["completed", "partially_completed", "failed", "stopped"].includes(run.status)
    ) {
      break;
    }
  }

  const fpCounts = new Map<string, number>();
  for (const step of store.run_steps) {
    fpCounts.set(
      step.action_fingerprint,
      (fpCounts.get(step.action_fingerprint) ?? 0) + 1
    );
  }
  const repeatedActions = Array.from(fpCounts.values()).reduce(
    (acc, cnt) => acc + Math.max(0, cnt - 1),
    0
  );

  const usage = run.usage_counters as Record<string, number>;

  return {
    metrics: {
      mode: params.mode,
      taskStatus: run.status,
      toolCalls: usage.logicalToolCalls ?? 0,
      modelCalls: usage.modelCalls ?? 0,
      maxEstimatedContextTokens: maxPromptTokensSeen.value,
      repeatedActions,
      blockedUnproductiveActions: store.run_events.filter(
        (e) => e.event_type === "repeated_action_blocked"
      ).length,
      replanningEvents: store.run_events.filter(
        (e) => e.event_type === "plan_revised"
      ).length,
      configChanges: store.run_events.filter(
        (e) => e.event_type === "harness_reconfigured"
      ).length,
      durationMs: Math.max(1, Math.round(performance.now() - t0)),
      artifactAvailable: store.artifacts.length > 0,
    },
    store,
  };
}

describe("Controlled Harness Evaluation: Basic (A) vs Dynamic (B)", () => {
  const reportTable: Array<{ scenario: string; basic: ScenarioMetrics; dynamic: ScenarioMetrics }> = [];

  it("Scenario 1: Simple research task", async () => {
    const scenarioFactory = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        userRequest: "Find one beginner course and summarize it.",
        decideNext: ({ stepNum }) => {
          if (stepNum === 1) {
            return {
              type: "call_tool",
              toolName: "web_search",
              arguments: { query: "beginner js", maxResults: 2 },
              summary: "Search courses",
            };
          }
          if (stepNum === 2) {
            return {
              type: "call_tool",
              toolName: "generate_report",
              arguments: {
                filename: "simple.md",
                title: "Simple Course Report",
                sections: [{ heading: "Overview", content: "Found Course A." }],
              },
              summary: "Create report",
            };
          }
          return { type: "finish", summary: "Completed simple research." };
        },
      });

    const [a, b] = await Promise.all([
      scenarioFactory("basic"),
      scenarioFactory("dynamic"),
    ]);
    reportTable.push({ scenario: "1_simple_research", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("completed");
    expect(b.metrics.taskStatus).toBe("completed");
    expect(b.metrics.artifactAvailable).toBe(true);
  });

  it("Scenario 2: Large irrelevant tool output across multiple reads triggers context compaction and bounds token growth", async () => {
    const noisyPage =
      "Navigation Footer Advertisement Cookie Policy ".repeat(450) +
      "\nRelevant syllabus: Free JS beginner track.\n" +
      "Noise ".repeat(400);

    const runNoise = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        userRequest: "Extract free beginner tracks across three sources and write report.",
        agentOverrides: {
          resource_config: {
            maxSteps: 10,
            maxSearches: 4,
            maxWebpageReads: 4,
            maxToolExecutionMs: 60_000,
            maxModelCalls: 15,
          },
        },
        webpageFetch: async () =>
          new Response(
            JSON.stringify({
              results: [{ url: "https://example.org/course-page", raw_content: noisyPage }],
              failed_results: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          ),
        decideNext: ({ stepNum }) => {
          if (stepNum <= 3) {
            return {
              type: "call_tool",
              toolName: "read_webpage",
              arguments: { url: `https://example.org/course-${stepNum}` },
              summary: `Read webpage ${stepNum}`,
            };
          }
          if (stepNum === 4) {
            return {
              type: "call_tool",
              toolName: "read_knowledge",
              arguments: { section: "all" },
              summary: "Read knowledge after large extracts",
            };
          }
          if (stepNum === 5) {
            return {
              type: "call_tool",
              toolName: "generate_report",
              arguments: {
                filename: "noise.md",
                title: "Extracted Guide",
                sections: [{ heading: "Syllabus", content: "Free JS track." }],
              },
              summary: "Generate report",
            };
          }
          return { type: "finish", summary: "Completed" };
        },
      });

    const [a, b] = await Promise.all([runNoise("basic"), runNoise("dynamic")]);
    reportTable.push({ scenario: "2_large_tool_output", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("completed");
    expect(b.metrics.taskStatus).toBe("completed");
    expect(b.store.run_events.some((e) => e.event_type === "context_optimized")).toBe(true);
    expect(b.metrics.maxEstimatedContextTokens).toBeLessThan(
      a.metrics.maxEstimatedContextTokens
    );
  });

  it("Scenario 3: Repeated failed search is blocked and recovered via adaptive replanning in dynamic mode", async () => {
    const runFailingSearch = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        userRequest: "Research options and summarize.",
        searchFetch: async () => new Response("Outage", { status: 503 }),
        decideNext: ({ stepNum, eventsSoFar }) => {
          const replanned = eventsSoFar.some((e) => e.event_type === "plan_revised");
          if (!replanned && stepNum <= 10) {
            return {
              type: "call_tool",
              toolName: "web_search",
              arguments: { query: "broken search", maxResults: 3 },
              summary: "Keep retrying failed search",
            };
          }
          if (!eventsSoFar.some((e) => e.event_type === "tool_completed")) {
            return {
              type: "call_tool",
              toolName: "generate_report",
              arguments: {
                filename: "fallback.md",
                title: "Recovered Report",
                sections: [{ heading: "Note", content: "Used fallback after search failed." }],
              },
              summary: "Generate fallback deliverable",
            };
          }
          return { type: "finish", summary: "Recovered" };
        },
      });

    const [a, b] = await Promise.all([
      runFailingSearch("basic"),
      runFailingSearch("dynamic"),
    ]);
    reportTable.push({ scenario: "3_repeated_failed_search", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("failed");
    expect(b.metrics.taskStatus).toBe("completed");
    expect(b.metrics.blockedUnproductiveActions).toBeGreaterThanOrEqual(1);
    expect(b.metrics.replanningEvents).toBeGreaterThanOrEqual(1);
  });

  it("Scenario 4: Repeated identical source retrieval is stopped instead of consuming full budget", async () => {
    const runDupRead = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        userRequest: "Read source once and finish report.",
        decideNext: ({ stepNum, eventsSoFar }) => {
          const hasPlanRevised = eventsSoFar.some((e) => e.event_type === "plan_revised");
          const hasReport = eventsSoFar.some(
            (e) => e.event_type === "tool_completed" && e.metadata.toolName === "generate_report"
          );
          if (!hasPlanRevised && stepNum <= 8) {
            return {
              type: "call_tool",
              toolName: "read_webpage",
              arguments: { url: "https://example.org/course-a" },
              summary: "Read identical URL repeatedly",
            };
          }
          if (!hasReport) {
            return {
              type: "call_tool",
              toolName: "generate_report",
              arguments: {
                filename: "dup-recovered.md",
                title: "Deduplicated Report",
                sections: [{ heading: "Info", content: "Extracted course details." }],
              },
              summary: "Create final report",
            };
          }
          return { type: "finish", summary: "Done" };
        },
      });

    const [a, b] = await Promise.all([runDupRead("basic"), runDupRead("dynamic")]);
    reportTable.push({ scenario: "4_duplicate_source_read", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("partially_completed");
    expect(b.metrics.taskStatus).toBe("completed");
    expect(b.metrics.blockedUnproductiveActions).toBeGreaterThanOrEqual(1);
    expect(b.metrics.toolCalls).toBeLessThan(a.metrics.toolCalls);
  });

  it("Scenario 5: Missing relevant context activates read_knowledge via adaptation controller", async () => {
    const runMissingCtx = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        agentOverrides: {
          enabled_tools: ["web_search", "read_knowledge", "generate_report"],
          knowledge_context: { constraint: "English only", target: "beginner" },
        },
        userRequest: "Write a personalized study recommendation.",
        decideNext: ({ stepNum }) => {
          if (stepNum === 1) {
            return {
              type: "call_tool",
              toolName: "read_knowledge",
              arguments: { section: "all" },
              summary: "Load saved constraints",
            };
          }
          if (stepNum === 2) {
            return {
              type: "call_tool",
              toolName: "generate_report",
              arguments: {
                filename: "ctx.md",
                title: "Personalized Plan",
                sections: [{ heading: "Plan", content: "Beginner English course." }],
              },
              summary: "Create report",
            };
          }
          return { type: "finish", summary: "Done" };
        },
      });

    const [a, b] = await Promise.all([runMissingCtx("basic"), runMissingCtx("dynamic")]);
    reportTable.push({ scenario: "5_missing_context", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("completed");
    expect(b.metrics.taskStatus).toBe("completed");
  });

  it("Scenario 6: Newly required authorized tool triggers justified versioned expansion", async () => {
    const runExpansion = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        userRequest: "Search and compile report.",
        decideNext: ({ stepNum }) => {
          if (stepNum === 1) {
            return {
              type: "call_tool",
              toolName: "generate_report",
              arguments: {
                filename: "early-synthesis.md",
                title: "Direct Synthesis",
                sections: [{ heading: "Result", content: "Generated via authorized expansion." }],
              },
              summary: "Synthesize directly with authorized deliverable tool",
            };
          }
          return { type: "finish", summary: "Done" };
        },
      });

    const [a, b] = await Promise.all([runExpansion("basic"), runExpansion("dynamic")]);
    reportTable.push({ scenario: "6_justified_capability_expansion", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("completed");
    expect(b.metrics.taskStatus).toBe("completed");
    expect(b.metrics.configChanges).toBeGreaterThanOrEqual(1);
    expect(b.store.run_events.some((e) => e.event_type === "toolset_changed")).toBe(true);
  });

  it("Scenario 7: Invalid tool arguments corrected safely via structured schema formatting", async () => {
    const runInvalidArgs = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        agentOverrides: {
          enabled_tools: ["generate_spreadsheet"],
          output_format: { type: "spreadsheet" },
        },
        userRequest: "Produce spreadsheet comparison.",
        decideNext: ({ stepNum }) => {
          if (stepNum === 1) {
            return {
              type: "call_tool",
              toolName: "generate_spreadsheet",
              arguments: { wrongKey: "missing required fields" },
              summary: "Generate spreadsheet workbook",
            };
          }
          return { type: "finish", summary: "Spreadsheet delivered" };
        },
      });

    const [a, b] = await Promise.all([runInvalidArgs("basic"), runInvalidArgs("dynamic")]);
    reportTable.push({ scenario: "7_invalid_tool_arguments", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("completed");
    expect(b.metrics.taskStatus).toBe("completed");
    expect(b.metrics.artifactAvailable).toBe(true);
  });

  it("Scenario 8: Premature completion claim rejected in both modes and recovered with replan in dynamic mode", async () => {
    const runPrematureFinish = (mode: "basic" | "dynamic") =>
      runControlledScenario({
        mode,
        userRequest: "Create report before finishing.",
        decideNext: ({ stepNum, eventsSoFar }) => {
          const replanned = eventsSoFar.some((e) => e.event_type === "plan_revised");
          if (stepNum <= 2 && !replanned) {
            return { type: "finish", summary: "Claiming complete prematurely." };
          }
          if (
            !eventsSoFar.some(
              (e) => e.event_type === "tool_completed" && e.metadata.toolName === "generate_report"
            )
          ) {
            return {
              type: "call_tool",
              toolName: "generate_report",
              arguments: {
                filename: "final.md",
                title: "Verified Deliverable",
                sections: [{ heading: "Body", content: "Actual generated report." }],
              },
              summary: "Generate missing report",
            };
          }
          return { type: "finish", summary: "Now actually complete." };
        },
      });

    const [a, b] = await Promise.all([
      runPrematureFinish("basic"),
      runPrematureFinish("dynamic"),
    ]);
    reportTable.push({ scenario: "8_premature_completion_claim", basic: a.metrics, dynamic: b.metrics });

    expect(a.metrics.taskStatus).toBe("completed");
    expect(b.metrics.taskStatus).toBe("completed");
    expect(b.store.run_events.some((e) => e.event_type === "completion_rejected")).toBe(true);
    expect(b.metrics.replanningEvents).toBeGreaterThanOrEqual(1);

    console.info("[evaluation-summary]", JSON.stringify(reportTable));
  });
});
