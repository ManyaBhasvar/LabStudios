import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CoreAgentOrchestrator } from "@/core/harness/orchestrator";
import { acquireRunLeaseForOwner, commitRunAdvanceForOwner } from "@/lib/database/runs";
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
import type { ApprovalRecord } from "@/types/approval";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type {
  CheckpointRecord,
  RunEventRecord,
  RunRecord,
  RunStatus,
  RunStepRecord,
} from "@/types/run";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";

class InMemorySupabaseStore {
  agents: AgentRecord[] = [];
  runs: RunRecord[] = [];
  run_steps: RunStepRecord[] = [];
  run_events: RunEventRecord[] = [];
  checkpoints: CheckpointRecord[] = [];
  evidence: EvidenceRecord[] = [];
  artifacts: ArtifactRecord[] = [];
  approvals: ApprovalRecord[] = [];
  operation_journal: Array<Record<string, unknown>> = [];
  resource_usage_windows: Array<Record<string, unknown>> = [];
  storage = new Map<string, Uint8Array>();

  seedAgent(overrides: Partial<AgentRecord> = {}): AgentRecord {
    const now = new Date().toISOString();
    const record: AgentRecord = {
      id: overrides.id ?? crypto.randomUUID(),
      owner_id: overrides.owner_id ?? OWNER_A,
      name: overrides.name ?? "Course Research Agent",
      description: overrides.description ?? "Researches courses and produces guides.",
      instructions:
        overrides.instructions ?? "Always read saved knowledge before searching.",
      knowledge_context: overrides.knowledge_context ?? {
        learnerLevel: "beginner",
        focus: "TypeScript and JavaScript",
      },
      model_config: overrides.model_config ?? {
        provider: "gemini",
        modelId: "gemini-3.5-flash-lite",
      },
      enabled_tools: overrides.enabled_tools ?? [
        "read_knowledge",
        "web_search",
        "read_webpage",
        "generate_report",
        "generate_spreadsheet",
      ],
      enabled_skills: overrides.enabled_skills ?? [],
      output_format: overrides.output_format ?? { type: "markdown" },
      success_criteria: overrides.success_criteria ?? [
        "Produce a downloadable markdown report.",
      ],
      permissions: overrides.permissions ?? { allowDestructiveActions: false },
      resource_config: overrides.resource_config ?? {
        maxSteps: 25,
        maxSearches: 12,
        maxWebpageReads: 10,
        maxToolExecutionMs: 180000,
        maxModelCalls: 30,
      },
      template_id: overrides.template_id ?? null,
      definition_version: overrides.definition_version ?? 1,
      created_at: overrides.created_at ?? now,
      updated_at: overrides.updated_at ?? now,
    };
    this.agents.push(record);
    return record;
  }

  asSupabaseClient(): SupabaseClient {
    return buildFakeSupabaseClient(this);
  }
}

function buildFakeSupabaseClient(store: InMemorySupabaseStore): SupabaseClient {

    const makeQueryBuilder = (table: string) => {
      const filters: Array<{ op: "eq" | "in" | "gte"; col: string; val: unknown }> = [];
      let orderBy: { col: string; ascending: boolean } | null = null;
      let limitCount: number | null = null;
      let mode: "select" | "insert" | "update" = "select";
      let payload: Record<string, unknown> | null = null;

      const matchesFilter = (row: Record<string, unknown>): boolean =>
        filters.every((f) => {
          if (f.op === "eq") return row[f.col] === f.val;
          if (f.op === "in") return Array.isArray(f.val) && f.val.includes(row[f.col]);
          if (f.op === "gte") return String(row[f.col] ?? "") >= String(f.val ?? "");
          return true;
        });

      const execute = async (): Promise<{ data: unknown; error: unknown }> => {
        const rows = (store as unknown as Record<string, unknown[]>)[table] ?? [];

        if (mode === "insert" && payload) {
          const now = new Date().toISOString();
          let record: Record<string, unknown>;
          if (table === "runs") {
            record = {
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
            };
          } else {
            record = {
              id: crypto.randomUUID(),
              ...payload,
              created_at: now,
              updated_at: now,
            };
          }
          rows.push(record);
          return { data: record, error: null };
        }

        if (mode === "update" && payload) {
          const matched: Record<string, unknown>[] = [];
          for (const rawRow of rows) {
            const row = rawRow as Record<string, unknown>;
            if (matchesFilter(row)) {
              Object.assign(row, payload, { updated_at: new Date().toISOString() });
              matched.push(row);
            }
          }
          return { data: matched, error: null };
        }

        let matched = (rows as Record<string, unknown>[]).filter((row) =>
          matchesFilter(row)
        );
        if (orderBy) {
          const { col, ascending } = orderBy;
          matched = [...matched].sort((a, b) => {
            const av = a[col] as number | string;
            const bv = b[col] as number | string;
            if (av < bv) return ascending ? -1 : 1;
            if (av > bv) return ascending ? 1 : -1;
            return 0;
          });
        }
        if (limitCount !== null) {
          matched = matched.slice(0, limitCount);
        }
        return { data: matched, error: null };
      };

      const builder = {
        select() {
          return builder;
        },
        insert(input: Record<string, unknown>) {
          mode = "insert";
          payload = input;
          return builder;
        },
        update(input: Record<string, unknown>) {
          mode = "update";
          payload = input;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push({ op: "eq", col, val });
          return builder;
        },
        in(col: string, val: unknown[]) {
          filters.push({ op: "in", col, val });
          return builder;
        },
        gte(col: string, val: unknown) {
          filters.push({ op: "gte", col, val });
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderBy = { col, ascending: opts?.ascending ?? true };
          return builder;
        },
        limit(n: number) {
          limitCount = n;
          return builder;
        },
        async single() {
          const res = await execute();
          const arr = Array.isArray(res.data) ? res.data : [res.data];
          if (arr.length === 0 || !arr[0]) {
            return { data: null, error: { code: "PGRST116", message: "No row" } };
          }
          return { data: { ...arr[0] }, error: null };
        },
        async maybeSingle() {
          const res = await execute();
          const arr = Array.isArray(res.data) ? res.data : [res.data];
          return { data: arr[0] ? { ...arr[0] } : null, error: null };
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?:
            | ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>)
            | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
          return execute().then(onfulfilled, onrejected);
        },
      };
      return builder;
    };

    const client = {
      from(table: string) {
        return makeQueryBuilder(table);
      },
      storage: {
        from() {
          return {
            async upload(path: string, bytes: Uint8Array) {
              store.storage.set(path, new Uint8Array(bytes));
              return { data: { path }, error: null };
            },
            async download(path: string) {
              const found = store.storage.get(path);
              if (!found) {
                return { data: null, error: { message: "Not found" } };
              }
              return {
                data: {
                  async arrayBuffer() {
                    return found.buffer.slice(
                      found.byteOffset,
                      found.byteOffset + found.byteLength
                    );
                  },
                },
                error: null,
              };
            },
            async remove(paths: string[]) {
              for (const p of paths) store.storage.delete(p);
              return { data: paths, error: null };
            },
          };
        },
      },
      async rpc(fnName: string, args: Record<string, unknown>) {
        if (fnName === "acquire_run_lease") {
          const run = store.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (!run) {
            return {
              data: { acquired: false, conflict_reason: "RUN_NOT_FOUND", run: null },
              error: null,
            };
          }
          if (
            !["pending", "running", "paused", "awaiting_input"].includes(run.status)
          ) {
            return {
              data: {
                acquired: false,
                conflict_reason: "RUN_NOT_ADVANCEABLE",
                run: { ...run },
              },
              error: null,
            };
          }
          const hasActiveLease =
            run.execution_lease_token !== null &&
            run.execution_lease_expires_at !== null &&
            new Date(run.execution_lease_expires_at).getTime() > Date.now();
          if (hasActiveLease) {
            return {
              data: {
                acquired: false,
                conflict_reason: "LEASE_ACTIVE",
                run: { ...run },
              },
              error: null,
            };
          }
          const recoveredExpiredLease =
            run.execution_lease_token !== null &&
            run.execution_lease_expires_at !== null &&
            new Date(run.execution_lease_expires_at).getTime() <= Date.now();
          const ttlMs = Number(args.p_lease_ttl_seconds ?? 60) * 1000;
          run.execution_lease_token = String(args.p_lease_token);
          run.execution_lease_expires_at = new Date(Date.now() + ttlMs).toISOString();
          run.started_at = run.started_at ?? new Date().toISOString();
          run.updated_at = new Date().toISOString();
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

        if (fnName === "release_run_lease") {
          const run = store.runs.find(
            (r) =>
              r.id === args.p_run_id &&
              r.owner_id === args.p_owner_id &&
              r.execution_lease_token === args.p_lease_token
          );
          if (!run) return { data: false, error: null };
          run.execution_lease_token = null;
          run.execution_lease_expires_at = null;
          return { data: true, error: null };
        }

        if (fnName === "commit_run_advance") {
          const run = store.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (
            !run ||
            run.execution_lease_token !== args.p_lease_token ||
            !run.execution_lease_expires_at ||
            new Date(run.execution_lease_expires_at).getTime() <= Date.now()
          ) {
            return {
              data: null,
              error: { code: "40001", message: "STALE_OR_INVALID_LEASE" },
            };
          }

          let stepId: string | null = null;
          const stepInput = args.p_step as Record<string, unknown> | null;
          if (stepInput) {
            const seq =
              store.run_steps.filter((s) => s.run_id === run.id).length + 1;
            const step: RunStepRecord = {
              id: crypto.randomUUID(),
              run_id: run.id,
              step_sequence: seq,
              action_name: String(stepInput.action_name),
              action_fingerprint: String(stepInput.action_fingerprint),
              status: stepInput.status as RunStepRecord["status"],
              input_payload: (stepInput.input_payload as Record<string, unknown>) ?? {},
              output_payload:
                (stepInput.output_payload as Record<string, unknown> | null) ?? null,
              failure_info:
                (stepInput.failure_info as Record<string, unknown> | null) ?? null,
              started_at: new Date().toISOString(),
              completed_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            };
            store.run_steps.push(step);
            stepId = step.id;
          }

          const evidenceList = (args.p_evidence as Array<Record<string, unknown>>) ?? [];
          for (const ev of evidenceList) {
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

          const eventList = (args.p_events as Array<Record<string, unknown>>) ?? [];
          for (const evt of eventList) {
            const seq =
              store.run_events.filter((e) => e.run_id === run.id).length + 1;
            store.run_events.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              event_sequence: seq,
              event_type: String(evt.event_type),
              message: String(evt.message),
              metadata: (evt.metadata as Record<string, unknown>) ?? {},
              created_at: new Date().toISOString(),
            });
          }

          const cp = args.p_checkpoint as Record<string, unknown> | null;
          if (cp) {
            const seq =
              store.checkpoints.filter((c) => c.run_id === run.id).length + 1;
            store.checkpoints.push({
              id: crypto.randomUUID(),
              run_id: run.id,
              checkpoint_sequence: seq,
              completed_step_index: Number(cp.completed_step_index ?? 0),
              execution_state: args.p_next_status as RunStatus,
              harness_config:
                (cp.harness_config as Record<string, unknown>) ?? run.harness_config,
              task_state: (cp.task_state as Record<string, unknown>) ?? {},
              created_at: new Date().toISOString(),
            });
          }

          run.status = args.p_next_status as RunStatus;
          run.current_stage = String(args.p_next_stage);
          if (args.p_harness_config) {
            run.harness_config = args.p_harness_config as Record<string, unknown>;
          }
          if (
            args.p_harness_config_version !== null &&
            args.p_harness_config_version !== undefined
          ) {
            run.harness_config_version = Number(args.p_harness_config_version);
          }
          if (args.p_usage_counters) {
            run.usage_counters = args.p_usage_counters as Record<string, unknown>;
          }
          if (args.p_total_steps !== null && args.p_total_steps !== undefined) {
            run.total_steps = Number(args.p_total_steps);
          }
          if (args.p_total_tokens !== null && args.p_total_tokens !== undefined) {
            run.total_tokens = Number(args.p_total_tokens);
          }
          if (
            args.p_total_tool_calls !== null &&
            args.p_total_tool_calls !== undefined
          ) {
            run.total_tool_calls = Number(args.p_total_tool_calls);
          }
          if (args.p_error_info !== undefined && args.p_error_info !== null) {
            run.error_info = args.p_error_info as Record<string, unknown>;
          }
          if (args.p_mark_completed) {
            run.completed_at = run.completed_at ?? new Date().toISOString();
          }
          run.execution_lease_token = null;
          run.execution_lease_expires_at = null;
          run.updated_at = new Date().toISOString();

          return {
            data: { run: { ...run }, step_id: stepId },
            error: null,
          };
        }

        if (fnName === "request_run_cancellation") {
          const run = store.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (!run) {
            return { data: null, error: { code: "P0002", message: "Not found" } };
          }
          if (
            ["completed", "partially_completed", "stopped", "failed"].includes(
              run.status
            )
          ) {
            return { data: { ...run }, error: null };
          }
          const target = String(args.p_target_status ?? "stopped") as
            | "stopped"
            | "paused";
          const hasActiveLease =
            run.execution_lease_token !== null &&
            run.execution_lease_expires_at !== null &&
            new Date(run.execution_lease_expires_at).getTime() > Date.now();
          run.cancellation_requested = true;
          if (!hasActiveLease) {
            run.status = target;
            if (target === "stopped") {
              run.completed_at = run.completed_at ?? new Date().toISOString();
            }
          }
          const seq =
            store.run_events.filter((e) => e.run_id === run.id).length + 1;
          store.run_events.push({
            id: crypto.randomUUID(),
            run_id: run.id,
            event_sequence: seq,
            event_type: hasActiveLease
              ? "cancellation_requested"
              : target === "paused"
                ? "run_paused"
                : "run_stopped",
            message: "Cancellation state recorded",
            metadata: { target_status: target, active_lease: hasActiveLease },
            created_at: new Date().toISOString(),
          });
          return { data: { ...run }, error: null };
        }

        if (fnName === "reserve_operation_resources") {
          const run = store.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (
            !run ||
            run.execution_lease_token !== args.p_lease_token ||
            !run.execution_lease_expires_at ||
            new Date(run.execution_lease_expires_at).getTime() <= Date.now()
          ) {
            return {
              data: null,
              error: { code: "40001", message: "STALE_OR_INVALID_LEASE" },
            };
          }

          const existingOp = store.operation_journal.find(
            (o) =>
              o.run_id === args.p_run_id &&
              o.operation_key === args.p_operation_key
          );
          if (existingOp) {
            return {
              data: {
                reserved: true,
                already_exists: true,
                quota_scope: null,
                reason: null,
                operation: { ...existingOp },
              },
              error: null,
            };
          }

          const nowIso = new Date().toISOString();
          const windowStart = `${nowIso.slice(0, 16)}:00.000Z`;
          const upsertWindow = (scopeType: string, scopeKey: string) => {
            let win = store.resource_usage_windows.find(
              (w) =>
                w.scope_type === scopeType &&
                w.scope_key === scopeKey &&
                w.window_start === windowStart
            );
            if (!win) {
              win = {
                scope_type: scopeType,
                scope_key: scopeKey,
                window_start: windowStart,
                model_attempts: 0,
                search_requests: 0,
                webpage_reads: 0,
                total_external_calls: 0,
                total_tokens: 0,
              };
              store.resource_usage_windows.push(win);
            }
            return win;
          };

          const sessWin = upsertWindow("owner_session", String(args.p_owner_id));
          const globWin = upsertWindow("global", "platform_global");

          const mDelta = Number(args.p_reserve_model_attempts ?? 0);
          const sDelta = Number(args.p_reserve_searches ?? 0);
          const wDelta = Number(args.p_reserve_webpage_reads ?? 0);

          if (args.p_enforce_windows) {
            if (
              Number(sessWin.model_attempts) + mDelta > Number(args.p_session_model_limit) ||
              Number(sessWin.search_requests) + sDelta > Number(args.p_session_search_limit) ||
              Number(sessWin.webpage_reads) + wDelta > Number(args.p_session_webpage_limit)
            ) {
              return {
                data: {
                  reserved: false,
                  already_exists: false,
                  quota_scope: "owner_session",
                  reason: "SESSION_WINDOW_QUOTA_EXCEEDED",
                  operation: null,
                },
                error: null,
              };
            }
            if (
              Number(globWin.model_attempts) + mDelta > Number(args.p_global_model_limit) ||
              Number(globWin.search_requests) + sDelta > Number(args.p_global_search_limit) ||
              Number(globWin.webpage_reads) + wDelta > Number(args.p_global_webpage_limit)
            ) {
              return {
                data: {
                  reserved: false,
                  already_exists: false,
                  quota_scope: "global",
                  reason: "GLOBAL_WINDOW_CAPACITY_EXCEEDED",
                  operation: null,
                },
                error: null,
              };
            }
          }

          for (const win of [sessWin, globWin]) {
            win.model_attempts = Number(win.model_attempts) + mDelta;
            win.search_requests = Number(win.search_requests) + sDelta;
            win.webpage_reads = Number(win.webpage_reads) + wDelta;
            win.total_external_calls =
              Number(win.total_external_calls) + mDelta + Number(args.p_reserve_tool_attempts ?? 0);
          }

          const newOp = {
            id: crypto.randomUUID(),
            owner_id: args.p_owner_id,
            run_id: args.p_run_id,
            step_sequence: Number(args.p_step_sequence ?? 1),
            operation_key: String(args.p_operation_key),
            operation_type: String(args.p_operation_type),
            tool_name: (args.p_tool_name as string | null) ?? null,
            action_fingerprint: String(args.p_action_fingerprint ?? ""),
            idempotency_key: (args.p_idempotency_key as string | null) ?? null,
            status: "started",
            reserved_model_attempts: mDelta,
            reserved_tool_attempts: Number(args.p_reserve_tool_attempts ?? 0),
            reserved_searches: sDelta,
            reserved_webpage_reads: wDelta,
            artifact_id: null,
            evidence_count: 0,
            failure_info: null,
            metadata: (args.p_metadata as Record<string, unknown>) ?? {},
            started_at: nowIso,
            completed_at: null,
            created_at: nowIso,
            updated_at: nowIso,
          };
          store.operation_journal.push(newOp);
          return {
            data: {
              reserved: true,
              already_exists: false,
              quota_scope: null,
              reason: null,
              operation: { ...newOp },
            },
            error: null,
          };
        }

        if (fnName === "reconcile_operation_journal") {
          const op = store.operation_journal.find(
            (o) => o.id === args.p_operation_id && o.owner_id === args.p_owner_id
          );
          if (!op) {
            return { data: null, error: { message: "Operation not found" } };
          }
          op.status = String(args.p_status);
          if (args.p_artifact_id != null) op.artifact_id = args.p_artifact_id;
          if (args.p_evidence_count != null) op.evidence_count = Number(args.p_evidence_count);
          if (args.p_failure_info != null) op.failure_info = args.p_failure_info;
          if (args.p_metadata != null) {
            op.metadata = {
              ...((op.metadata as Record<string, unknown>) ?? {}),
              ...(args.p_metadata as Record<string, unknown>),
            };
          }
          const nowIso = new Date().toISOString();
          if (args.p_status !== "started" && args.p_status !== "pending") {
            op.completed_at = nowIso;
          }
          op.updated_at = nowIso;
          const tDelta = Math.max(0, Number(args.p_tokens_delta ?? 0));
          if (tDelta > 0) {
            for (const win of store.resource_usage_windows) {
              if (
                (win.scope_type === "owner_session" && win.scope_key === args.p_owner_id) ||
                (win.scope_type === "global" && win.scope_key === "platform_global")
              ) {
                win.total_tokens = Number(win.total_tokens) + tDelta;
              }
            }
          }
          return { data: { ...op }, error: null };
        }

        if (fnName === "create_or_get_pending_approval") {
          const nowIso = new Date().toISOString();
          for (const a of store.approvals) {
            if (
              a.run_id === args.p_run_id &&
              a.owner_id === args.p_owner_id &&
              a.status === "pending" &&
              new Date(a.expires_at).getTime() <= Date.now()
            ) {
              a.status = "expired";
            }
          }
          const existing = store.approvals.find(
            (a) =>
              a.run_id === args.p_run_id &&
              a.owner_id === args.p_owner_id &&
              (a.idempotency_key === args.p_idempotency_key ||
                (a.action_hash === args.p_action_hash && a.status === "pending"))
          );
          if (existing) {
            return { data: { created: false, approval: { ...existing } }, error: null };
          }
          const ttlSec = Math.max(60, Math.min(Number(args.p_ttl_seconds ?? 900), 86400));
          const created: ApprovalRecord = {
            id: crypto.randomUUID(),
            owner_id: String(args.p_owner_id),
            run_id: String(args.p_run_id),
            protected_action: String(args.p_protected_action),
            target_resource: String(args.p_target_resource),
            action_payload: (args.p_action_payload as Record<string, unknown>) ?? {},
            action_hash: String(args.p_action_hash),
            status: "pending",
            expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(),
            decided_at: null,
            consumed_at: null,
            idempotency_key: String(args.p_idempotency_key),
            operation_id: null,
            decision_reason: null,
            execution_status: "not_started",
            execution_error: null,
            created_at: nowIso,
          };
          store.approvals.push(created);
          store.run_events.push({
            id: crypto.randomUUID(),
            run_id: String(args.p_run_id),
            event_sequence: store.run_events.filter((e) => e.run_id === args.p_run_id).length + 1,
            event_type: "approval_requested",
            message: `Human approval requested for ${created.protected_action}.`,
            metadata: { approvalId: created.id, actionHash: created.action_hash },
            created_at: nowIso,
          });
          return { data: { created: true, approval: { ...created } }, error: null };
        }

        if (fnName === "decide_approval_atomic") {
          const app = store.approvals.find(
            (a) => a.id === args.p_approval_id && a.owner_id === args.p_owner_id
          );
          if (!app) return { data: null, error: { message: "APPROVAL_NOT_FOUND" } };
          if (app.action_hash !== args.p_expected_action_hash) {
            return { data: null, error: { message: "ACTION_HASH_MISMATCH" } };
          }
          if (app.status === "pending" && new Date(app.expires_at).getTime() <= Date.now()) {
            app.status = "expired";
            return { data: null, error: { message: "APPROVAL_EXPIRED" } };
          }
          if (app.status !== "pending") {
            return { data: null, error: { message: `APPROVAL_NOT_PENDING:${app.status}` } };
          }
          app.status = String(args.p_decision) as ApprovalRecord["status"];
          app.decided_at = new Date().toISOString();
          app.decision_reason = args.p_reason ? String(args.p_reason) : null;
          store.run_events.push({
            id: crypto.randomUUID(),
            run_id: app.run_id,
            event_sequence: store.run_events.filter((e) => e.run_id === app.run_id).length + 1,
            event_type: app.status === "approved" ? "approval_granted" : "approval_rejected",
            message: `Approval ${app.status}`,
            metadata: { approvalId: app.id, actionHash: app.action_hash },
            created_at: new Date().toISOString(),
          });
          return { data: { ...app }, error: null };
        }

        if (fnName === "claim_approved_action_atomic") {
          const app = store.approvals.find(
            (a) => a.id === args.p_approval_id && a.owner_id === args.p_owner_id
          );
          if (!app) return { data: null, error: { message: "APPROVAL_NOT_FOUND" } };
          if (app.status === "consumed" || app.consumed_at) {
            return { data: null, error: { message: "APPROVAL_ALREADY_CONSUMED" } };
          }
          if (["started", "succeeded", "outcome_unknown"].includes(app.execution_status)) {
            return { data: null, error: { message: `APPROVAL_EXECUTION_CONFLICT:${app.execution_status}` } };
          }
          if (app.status !== "approved") {
            return { data: null, error: { message: `APPROVAL_NOT_APPROVED:${app.status}` } };
          }
          if (new Date(app.expires_at).getTime() <= Date.now()) {
            app.status = "expired";
            return { data: null, error: { message: "APPROVAL_EXPIRED" } };
          }
          if (
            app.action_hash !== args.p_expected_action_hash ||
            app.target_resource !== args.p_expected_target
          ) {
            return { data: null, error: { message: "ACTION_BINDING_MISMATCH" } };
          }
          const nowIso = new Date().toISOString();
          const op = {
            id: crypto.randomUUID(),
            owner_id: app.owner_id,
            run_id: app.run_id,
            step_sequence: store.run_steps.filter((s) => s.run_id === app.run_id).length + 1,
            operation_key: String(args.p_operation_key),
            operation_type: "approval_execution",
            tool_name: app.protected_action,
            action_fingerprint: app.action_hash,
            idempotency_key: app.idempotency_key,
            status: "started",
            reserved_model_attempts: 0,
            reserved_tool_attempts: 0,
            reserved_searches: 0,
            reserved_webpage_reads: 0,
            artifact_id: app.target_resource,
            evidence_count: 0,
            failure_info: null,
            metadata: { approvalId: app.id, destructive: true },
            started_at: nowIso,
            completed_at: null,
            created_at: nowIso,
            updated_at: nowIso,
          };
          store.operation_journal.push(op);
          app.status = "consumed";
          app.consumed_at = nowIso;
          app.execution_status = "started";
          app.operation_id = op.id;
          store.run_events.push({
            id: crypto.randomUUID(),
            run_id: app.run_id,
            event_sequence: store.run_events.filter((e) => e.run_id === app.run_id).length + 1,
            event_type: "protected_action_started",
            message: `Started ${app.protected_action}`,
            metadata: { approvalId: app.id, operationId: op.id },
            created_at: nowIso,
          });
          return { data: { approval: { ...app }, operation: { ...op } }, error: null };
        }

        if (fnName === "finalize_approved_action") {
          const app = store.approvals.find(
            (a) => a.id === args.p_approval_id && a.owner_id === args.p_owner_id
          );
          if (!app) return { data: null, error: { message: "APPROVAL_NOT_FOUND" } };
          if (args.p_artifact_deleted && args.p_artifact_id) {
            const art = store.artifacts.find(
              (x) => x.id === args.p_artifact_id && x.owner_id === args.p_owner_id
            );
            if (art) art.status = "deleted";
          }
          const op = store.operation_journal.find((o) => o.id === args.p_operation_id);
          if (op) {
            op.status = String(args.p_exec_status);
            op.failure_info = args.p_error ?? null;
          }
          app.execution_status = String(args.p_exec_status) as ApprovalRecord["execution_status"];
          app.execution_error = (args.p_error as Record<string, unknown> | null) ?? null;
          store.run_events.push({
            id: crypto.randomUUID(),
            run_id: app.run_id,
            event_sequence: store.run_events.filter((e) => e.run_id === app.run_id).length + 1,
            event_type: app.execution_status === "succeeded" ? "protected_action_completed" : "protected_action_failed",
            message: `Finalized ${app.protected_action}: ${app.execution_status}`,
            metadata: { approvalId: app.id, operationId: args.p_operation_id },
            created_at: new Date().toISOString(),
          });
          return { data: { ...app }, error: null };
        }

        if (fnName === "resume_run_from_approval") {
          const run = store.runs.find(
            (r) => r.id === args.p_run_id && r.owner_id === args.p_owner_id
          );
          if (!run) return { data: null, error: { code: "P0002", message: "Run not found" } };
          if (run.status === "awaiting_approval") {
            const cp = args.p_checkpoint as Record<string, unknown> | null;
            if (cp) {
              store.checkpoints.push({
                id: crypto.randomUUID(),
                run_id: run.id,
                checkpoint_sequence: store.checkpoints.filter((c) => c.run_id === run.id).length + 1,
                completed_step_index: Number(cp.completed_step_index ?? run.total_steps),
                execution_state: (args.p_next_status as RunStatus) ?? "running",
                harness_config: (cp.harness_config as Record<string, unknown>) ?? run.harness_config,
                task_state: (cp.task_state as Record<string, unknown>) ?? {},
                created_at: new Date().toISOString(),
              });
            }
            for (const evt of (args.p_events as Array<Record<string, unknown>>) ?? []) {
              store.run_events.push({
                id: crypto.randomUUID(),
                run_id: run.id,
                event_sequence: store.run_events.filter((e) => e.run_id === run.id).length + 1,
                event_type: String(evt.event_type),
                message: String(evt.message ?? ""),
                metadata: (evt.metadata as Record<string, unknown>) ?? {},
                created_at: new Date().toISOString(),
              });
            }
            run.status = (args.p_next_status as RunStatus) ?? "running";
            run.current_stage = String(args.p_next_stage ?? "evaluating");
            run.updated_at = new Date().toISOString();
          }
          return { data: { ...run }, error: null };
        }

        throw new Error(`Unexpected RPC ${fnName}`);
      },
    };

    return client as unknown as SupabaseClient;
}

function createScriptedAIGateway(decisions: unknown[]) {
  let decisionIndex = 0;
  const seenInputs: string[] = [];

  const mockProvider: AIProvider = {
    id: "gemini",
    async generateText(request: AIRequest): Promise<AIResponse<string>> {
      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: "ok",
        finishReason: "stop",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        durationMs: 5,
        requestId: request.requestId ?? "req",
        attemptCount: 1,
      };
    },
    async generateStructured<TOutput>(
      request: StructuredAIRequest<TOutput>
    ): Promise<AIResponse<TOutput>> {
      seenInputs.push(request.input ?? "");
      let payload: unknown;

      if (request.schemaName === "task_analysis") {
        payload = {
          objective: "Complete requested research and prepare deliverable",
          requiredOutcome: "Verified markdown report saved as artifact",
          relevantContextSummary: "User preferences provided in knowledge context.",
          missingInformation: [],
          applicableTools: ["read_knowledge", "web_search", "generate_report"],
          expectedDeliverable: "markdown",
          derivedSuccessCriteria: ["Generate a markdown report artifact."],
        };
      } else if (request.schemaName === "execution_plan") {
        payload = {
          objective: "Complete requested research and prepare deliverable",
          steps: [
            {
              id: "step_1",
              title: "Read workspace knowledge",
              expectedTools: ["read_knowledge"],
            },
            {
              id: "step_2",
              title: "Generate markdown report",
              expectedTools: ["generate_report"],
            },
          ],
        };
      } else {
        payload = decisions[Math.min(decisionIndex, decisions.length - 1)];
        decisionIndex += 1;
      }

      const parsed = request.schema.parse(payload);
      return {
        provider: "gemini",
        modelId: request.modelId ?? "gemini-3.5-flash-lite",
        data: parsed,
        finishReason: "stop",
        usage: { inputTokens: 50, outputTokens: 30, totalTokens: 80 },
        durationMs: 12,
        requestId: request.requestId ?? "req-structured",
        attemptCount: 1,
      };
    },
    async listModels(): Promise<AIModelDescriptor[]> {
      return [];
    },
  };

  const providerRegistry = new ProviderRegistry().register(mockProvider);
  const modelRegistry = new ModelRegistry({
    GEMINI_API_KEY: "test-key",
    GEMINI_MODEL_ID: "gemini-3.5-flash-lite",
  });

  return {
    gateway: new AIGateway({ providerRegistry, modelRegistry }),
    seenInputs,
  };
}

function buildOrchestrator(store: InMemorySupabaseStore, decisions: unknown[]) {
  const client = store.asSupabaseClient();
  const { gateway: aiGateway, seenInputs } = createScriptedAIGateway(decisions);
  const toolGateway = createDefaultToolGateway({
    webSearch: {
      env: { TAVILY_API_KEY: "tvly-test" },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            query: "beginner typescript",
            results: [
              {
                title: "TypeScript Handbook",
                url: "https://www.typescriptlang.org/docs/",
                content: "Official TypeScript handbook for beginners.",
                score: 0.92,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    },
    webpageReader: {
      env: { TAVILY_API_KEY: "tvly-test" },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                url: "https://www.typescriptlang.org/docs/",
                raw_content: "TypeScript for New Programmers and JS Programmers.",
              },
            ],
            failed_results: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    },
    spreadsheetGenerator: {
      storageFactory: () => {
        throw new Error("Unused in test unless called");
      },
    },
    reportGenerator: {
      storageFactory: () => {
        // Defer to orchestrator's supabase client via PrivateArtifactStorageService pattern
        return {
          async saveArtifact(params) {
            const path = `${params.ownerId}/${params.runId}/${params.invocationId}-${params.filename}`;
            store.storage.set(path, new Uint8Array(params.bytes));
            const rec: ArtifactRecord = {
              id: crypto.randomUUID(),
              owner_id: params.ownerId,
              run_id: params.runId,
              file_name: params.filename,
              file_format: params.fileFormat,
              mime_type: params.mimeType,
              storage_reference: path,
              file_size: params.bytes.byteLength,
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
        };
      },
    },
  });

  const orchestrator = new CoreAgentOrchestrator({
    supabaseClient: client,
    aiGateway,
    toolGateway,
  });

  return { orchestrator, client, seenInputs };
}

describe("CoreAgentOrchestrator", () => {
  it("captures an immutable agent snapshot at startRun even if the agent is edited afterwards", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      name: "Original Name",
      instructions: "Original Instructions",
      enabled_tools: ["read_knowledge", "generate_report"],
    });
    const { orchestrator } = buildOrchestrator(store, []);

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Prepare a quick TypeScript study guide.",
    });

    // Mutate agent after startRun
    agent.name = "Mutated Name";
    agent.instructions = "Mutated Instructions";
    agent.enabled_tools = ["web_search"];
    agent.definition_version = 2;

    expect(run.status).toBe("pending");
    expect(run.agent_definition_snapshot.name).toBe("Original Name");
    expect(run.agent_definition_snapshot.instructions).toBe("Original Instructions");
    expect(run.agent_definition_snapshot.definition_version).toBe(1);
    expect((await orchestrator.getRun(run.id, OWNER_A)).agent_definition_snapshot.definition_version).toBe(1);
    expect(run.agent_definition_snapshot.enabled_tools).toEqual([
      "read_knowledge",
      "generate_report",
    ]);
    expect(store.run_events[0].event_type).toBe("run_created");
    expect(store.checkpoints[0].execution_state).toBe("pending");

    await expect(orchestrator.getRun(run.id, OWNER_B)).rejects.toThrow();
  });

  it("plans automatically, executes tools, rejects premature finish, accepts verified finish", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      enabled_tools: ["read_knowledge", "generate_report"],
      output_format: { type: "markdown" },
    });

    const { orchestrator } = buildOrchestrator(store, [
      // Premature finish before generating report -> must be rejected by completion gate
      {
        type: "finish",
        summary: "Everything looks complete.",
      },
      {
        type: "call_tool",
        toolName: "read_knowledge",
        arguments: { section: "all" },
        summary: "Read saved learner preferences",
      },
      {
        type: "call_tool",
        toolName: "generate_report",
        arguments: {
          filename: "ts-guide.md",
          title: "TypeScript Guide",
          sections: [
            {
              heading: "Overview",
              content: "Structured beginner study plan.",
            },
          ],
        },
        summary: "Generate the final markdown report artifact",
      },
      {
        type: "finish",
        summary: "Report generated and verified.",
      },
    ]);

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Create a beginner TypeScript study report.",
    });

    const planResult = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(planResult.outcome).toBe("planned");
    expect(planResult.run.status).toBe("running");

    const prematureFinish = await orchestrator.advanceRun(run.id, {
      ownerId: OWNER_A,
    });
    expect(prematureFinish.outcome).toBe("completion_rejected");
    expect(prematureFinish.run.status).toBe("running");

    const readStep = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(readStep.outcome).toBe("tool_executed");
    expect(store.run_steps.at(-1)?.status).toBe("completed");
    expect(store.run_steps.at(-1)?.action_name).toBe("read_knowledge");

    const reportStep = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(reportStep.outcome).toBe("tool_executed");
    expect(store.artifacts).toHaveLength(1);

    const finalResult = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(finalResult.outcome).toBe("completed");
    expect(finalResult.run.status).toBe("completed");
    expect(finalResult.run.completed_at).toBeTruthy();
  });

  it("rejects disabled or unknown tools safely without crashing the run", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      enabled_tools: ["read_knowledge"],
      output_format: { type: "markdown" },
    });

    const { orchestrator } = buildOrchestrator(store, [
      {
        type: "call_tool",
        toolName: "web_search",
        arguments: { query: "unauthorized search" },
        summary: "Attempt disabled tool",
      },
      {
        type: "call_tool",
        toolName: "nonexistent_tool",
        arguments: {},
        summary: "Attempt unregistered tool",
      },
    ]);

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Check knowledge context.",
    });

    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // plan
    const disabledAttempt = await orchestrator.advanceRun(run.id, {
      ownerId: OWNER_A,
    });
    expect(disabledAttempt.outcome).toBe("tool_executed");
    expect(store.run_steps.at(-1)?.status).toBe("failed");
    expect(store.run_events.some((e) => e.event_type === "tool_failed")).toBe(true);

    const unknownAttempt = await orchestrator.advanceRun(run.id, {
      ownerId: OWNER_A,
    });
    expect(unknownAttempt.outcome).toBe("tool_executed");
    expect(store.run_steps.at(-1)?.status).toBe("failed");
  });

  it("handles ask_user, awaiting_input pause, submitUserInput, and continuation", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      enabled_tools: ["generate_report"],
      output_format: { type: "markdown" },
    });

    const { orchestrator, seenInputs } = buildOrchestrator(store, [
      {
        type: "ask_user",
        question: "What weekly study hours do you prefer?",
      },
      {
        type: "call_tool",
        toolName: "generate_report",
        arguments: {
          filename: "plan.md",
          title: "Custom Plan",
          sections: [{ heading: "Schedule", content: "10 hours/week" }],
        },
        summary: "Create personalized report",
      },
      {
        type: "finish",
        summary: "Personalized report created.",
      },
    ]);

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Build a personalized study schedule.",
    });
    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // plan

    const asked = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(asked.outcome).toBe("awaiting_input");
    expect(asked.run.status).toBe("awaiting_input");

    // Advancing while awaiting_input without submitting input stays awaiting_input
    const blockedAdvance = await orchestrator.advanceRun(run.id, {
      ownerId: OWNER_A,
    });
    expect(blockedAdvance.outcome).toBe("awaiting_input");

    const resumed = await orchestrator.submitUserInput(
      run.id,
      OWNER_A,
      "I can study 10 hours per week."
    );
    expect(resumed.status).toBe("running");

    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(seenInputs.at(-1)).toContain("10 hours per week");
    const finished = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(finished.outcome).toBe("completed");
  });

  it("blocks destructive delete_artifact execution with awaiting_approval", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      enabled_tools: ["delete_artifact"],
      output_format: { type: "markdown" },
    });

    const { orchestrator } = buildOrchestrator(store, [
      {
        type: "call_tool",
        toolName: "delete_artifact",
        arguments: { artifactId: "33333333-3333-4333-8333-333333333333" },
        summary: "Try to delete artifact",
      },
    ]);

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Delete the old artifact.",
    });
    const targetPath = `owners/${OWNER_A}/runs/${run.id}/seed-old.md`;
    store.storage.set(targetPath, new TextEncoder().encode("# Old Report\nContent"));
    store.artifacts.push({
      id: "33333333-3333-4333-8333-333333333333",
      owner_id: OWNER_A,
      run_id: run.id,
      file_name: "old.md",
      file_format: "md",
      mime_type: "text/markdown",
      storage_reference: targetPath,
      file_size: 20,
      status: "ready",
      created_at: new Date().toISOString(),
    });
    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // plan

    const approvalGate = await orchestrator.advanceRun(run.id, {
      ownerId: OWNER_A,
    });
    expect(approvalGate.outcome).toBe("awaiting_approval");
    expect(approvalGate.run.status).toBe("awaiting_approval");
    expect(
      store.run_events.some((e) => e.event_type === "approval_required")
    ).toBe(true);
  });

  it("rejects simultaneous lease acquisition and stale lease commits", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent();
    const { orchestrator, client } = buildOrchestrator(store, []);

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Test locking.",
    });

    const lease1 = crypto.randomUUID();
    const lease2 = crypto.randomUUID();

    const acq1 = await acquireRunLeaseForOwner(client, OWNER_A, run.id, lease1, 60);
    expect(acq1.acquired).toBe(true);

    // Simultaneous advanceRun must detect active lease cleanly
    const conflict = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(conflict.outcome).toBe("lease_conflict");

    // Stale/wrong lease token commit must throw CONFLICT
    await expect(
      commitRunAdvanceForOwner(client, {
        runId: run.id,
        ownerId: OWNER_A,
        leaseToken: lease2,
        nextStatus: "running",
        nextStage: "executing",
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("enforces deterministic maxSteps budget and transitions honestly", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      enabled_tools: ["read_knowledge"],
      resource_config: {
        maxSteps: 1,
        maxSearches: 5,
        maxWebpageReads: 5,
        maxToolExecutionMs: 60000,
        maxModelCalls: 10,
      },
      output_format: { type: "markdown" },
    });

    const { orchestrator } = buildOrchestrator(store, [
      {
        type: "call_tool",
        toolName: "read_knowledge",
        arguments: {},
        summary: "First allowed step",
      },
      {
        type: "call_tool",
        toolName: "read_knowledge",
        arguments: {},
        summary: "Second step should be blocked by budget",
      },
    ]);

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Run bounded execution.",
    });
    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // plan
    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // step 1 completes
    const budgetStop = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });

    expect(budgetStop.outcome).toBe("partially_completed");
    expect(budgetStop.run.status).toBe("partially_completed");
    expect(store.run_events.some((e) => e.event_type === "budget_exceeded")).toBe(
      true
    );
  });

  it("supports requestStop and caller AbortSignal cancellation", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent();
    const { orchestrator } = buildOrchestrator(store, []);

    const run1 = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "First run to stop.",
    });
    const stopped1 = await orchestrator.requestStop(run1.id, OWNER_A);
    expect(stopped1.status).toBe("stopped");
    const afterStop = await orchestrator.advanceRun(run1.id, { ownerId: OWNER_A });
    expect(afterStop.outcome).toBe("stopped");

    const run2 = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Second run cancelled via AbortSignal.",
    });
    const controller = new AbortController();
    controller.abort();
    const aborted = await orchestrator.advanceRun(run2.id, {
      ownerId: OWNER_A,
      abortSignal: controller.signal,
    });
    expect(aborted.outcome).toBe("stopped");
    expect(aborted.run.status).toBe("stopped");
  });

  it("persists runtime harness versions (V1 -> V2 -> V3) and emits context_optimized on oversized webpage output", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      enabled_tools: ["read_knowledge", "web_search", "read_webpage", "generate_report"],
      output_format: { type: "markdown" },
    });

    const oversizedPageText = "Course Header Nav Bar Footer ".repeat(260) +
      " JavaScript Beginner Course details: completely free with exercises.";

    const client = store.asSupabaseClient();
    const { gateway: aiGateway } = createScriptedAIGateway([
      {
        type: "call_tool",
        toolName: "web_search",
        arguments: { query: "beginner js", maxResults: 3 },
        summary: "Search for JS courses",
      },
      {
        type: "call_tool",
        toolName: "read_webpage",
        arguments: { url: "https://example.org/js" },
        summary: "Read discovered JS course page",
      },
      {
        type: "call_tool",
        toolName: "generate_report",
        arguments: {
          filename: "js-report.md",
          title: "JS Course Guide",
          sections: [
            { heading: "JavaScript Beginner Course", content: "Level: Beginner. Source: https://example.org/js" },
          ],
        },
        summary: "Create final report",
      },
      {
        type: "finish",
        summary: "Completed with dynamic adaptation and context compaction.",
      },
    ]);

    const toolGateway = createDefaultToolGateway({
      webSearch: {
        env: { TAVILY_API_KEY: "tvly-test" },
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              query: "beginner js",
              results: [
                {
                  title: "JS Course",
                  url: "https://example.org/js",
                  content: "Free course",
                  score: 0.9,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          ),
      },
      webpageReader: {
        env: { TAVILY_API_KEY: "tvly-test" },
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              results: [{ url: "https://example.org/js", raw_content: oversizedPageText }],
              failed_results: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          ),
      },
      reportGenerator: {
        storageFactory: () => ({
          async saveArtifact(params) {
            const path = `${params.ownerId}/${params.runId}/${params.invocationId}-${params.filename}`;
            store.storage.set(path, new Uint8Array(params.bytes));
            const rec: ArtifactRecord = {
              id: crypto.randomUUID(),
              owner_id: params.ownerId,
              run_id: params.runId,
              file_name: params.filename,
              file_format: params.fileFormat,
              mime_type: params.mimeType,
              storage_reference: path,
              file_size: params.bytes.byteLength,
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
    });

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Research a beginner JavaScript course and write a report.",
    });

    expect(run.harness_config_version).toBe(1);
    expect(store.run_events.some((e) => e.event_type === "harness_compiled")).toBe(true);

    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // plan
    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // web_search
    const extractRes = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // adapts V1->V2, read_webpage
    expect(extractRes.run.harness_config_version).toBe(2);

    const synthRes = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // adapts V2->V3, compacts oversized extract, generate_report
    expect(synthRes.run.harness_config_version).toBe(3);

    const doneRes = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // adapts V3->V4 verify, finish
    expect(doneRes.outcome).toBe("completed");
    expect(store.run_events.some((e) => e.event_type === "harness_reconfigured")).toBe(true);
    expect(store.run_events.some((e) => e.event_type === "toolset_changed")).toBe(true);
    expect(store.run_events.some((e) => e.event_type === "context_optimized")).toBe(true);
  });

  it("blocks repeated failing searches via LoopDetector, requests bounded replanning, and recovers to completion", async () => {
    const store = new InMemorySupabaseStore();
    const agent = store.seedAgent({
      enabled_tools: ["read_knowledge", "web_search", "generate_report"],
      output_format: { type: "markdown" },
    });

    const client = store.asSupabaseClient();
    const { gateway: aiGateway } = createScriptedAIGateway([
      {
        type: "call_tool",
        toolName: "web_search",
        arguments: { query: "failing query", maxResults: 3 },
        summary: "Search attempt 1",
      },
      {
        type: "call_tool",
        toolName: "web_search",
        arguments: { query: "failing query", maxResults: 3 },
        summary: "Search attempt 2 (fails and triggers loop guard + replan request)",
      },
      // Replanner runs automatically in advance 4 ("replanned"), then model runs read_knowledge -> generate_report -> finish
      {
        type: "call_tool",
        toolName: "read_knowledge",
        arguments: { section: "all" },
        summary: "Fall back to authorized knowledge context after search failures",
      },
      {
        type: "call_tool",
        toolName: "generate_report",
        arguments: {
          filename: "recovered-report.md",
          title: "Recovered Report",
          sections: [
            { heading: "Summary", content: "Synthesized using verified local knowledge." },
          ],
        },
        summary: "Create recovered deliverable",
      },
      {
        type: "finish",
        summary: "Recovered cleanly via adaptive replan.",
      },
    ]);

    const toolGateway = createDefaultToolGateway({
      webSearch: {
        env: { TAVILY_API_KEY: "tvly-test" },
        fetchFn: async () => new Response("Provider outage", { status: 503 }),
      },
      reportGenerator: {
        storageFactory: () => ({
          async saveArtifact(params) {
            const path = `${params.ownerId}/${params.runId}/${params.invocationId}-${params.filename}`;
            store.storage.set(path, new Uint8Array(params.bytes));
            const rec: ArtifactRecord = {
              id: crypto.randomUUID(),
              owner_id: params.ownerId,
              run_id: params.runId,
              file_name: params.filename,
              file_format: params.fileFormat,
              mime_type: params.mimeType,
              storage_reference: path,
              file_size: params.bytes.byteLength,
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
    });

    const run = await orchestrator.startRun({
      ownerId: OWNER_A,
      agentId: agent.id,
      userRequest: "Research course options or synthesize from saved preferences.",
    });

    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // plan
    const step1 = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // fail 1
    expect(step1.outcome).toBe("tool_executed");
    const step2 = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // fail 2 -> loop detected & replan_requested
    expect(step2.outcome).toBe("tool_executed");

    const replanned = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // executes bounded replan
    expect(replanned.outcome).toBe("replanned");

    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // read_knowledge
    await orchestrator.advanceRun(run.id, { ownerId: OWNER_A }); // generate_report
    const finished = await orchestrator.advanceRun(run.id, { ownerId: OWNER_A });
    expect(finished.outcome).toBe("completed");
    expect(store.run_events.some((e) => e.event_type === "loop_detected")).toBe(true);
    expect(store.run_events.some((e) => e.event_type === "repeated_action_blocked")).toBe(true);
    expect(store.run_events.some((e) => e.event_type === "replan_requested")).toBe(true);
    expect(store.run_events.some((e) => e.event_type === "plan_revised")).toBe(true);
  });
});
