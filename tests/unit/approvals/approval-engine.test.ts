import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HumanApprovalEngine } from "@/core/approvals/engine";
import {
  canonicalizeProtectedPayload,
  computeApprovalActionHash,
  verifyExactApprovalBinding,
} from "@/core/approvals/action-binding";
import { ProtectedActionExecutor } from "@/core/approvals/executor";
import type { AgentDefinition } from "@/core/harness/types";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { OperationJournalRecord } from "@/lib/database/usage";
import { createSignedDemoSession } from "@/lib/session/demo-session";
import type { ApprovalRecord } from "@/types/approval";
import type { ArtifactRecord } from "@/types/artifact";
import type { RunRecord } from "@/types/run";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const AGENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RUN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildMockApprovalEnv() {
  const approvals: ApprovalRecord[] = [];
  const journal: OperationJournalRecord[] = [];
  const artifacts: ArtifactRecord[] = [];
  const storage = new Map<string, Uint8Array>();
  const events: Array<{ event_type: string; metadata: Record<string, unknown> }> = [];
  const runs: RunRecord[] = [];

  const now = new Date().toISOString();
  runs.push({
    id: RUN_ID,
    owner_id: OWNER_A,
    agent_id: AGENT_ID,
    agent_definition_snapshot: {
      id: AGENT_ID,
      owner_id: OWNER_A,
      name: "Approval Agent",
      description: "Deletes only when approved",
      instructions: "Follow approval rules.",
      knowledge_context: {},
      model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
      enabled_tools: ["read_knowledge", "generate_report", "delete_artifact"],
      enabled_skills: [],
      output_format: { type: "markdown" },
      success_criteria: ["Done"],
      permissions: { allowDestructiveActions: false },
      resource_config: { maxSteps: 10, maxSearches: 5, maxWebpageReads: 5, maxToolExecutionMs: 60000, maxModelCalls: 12 },
      template_id: null,
      definition_version: 1,
      created_at: now,
      updated_at: now,
    },
    user_request: "Clean up temp artifact",
    status: "awaiting_approval",
    current_stage: "evaluating",
    harness_config: {},
    harness_config_version: 1,
    execution_budgets: {},
    usage_counters: {},
    total_steps: 1,
    total_tokens: 100,
    total_tool_calls: 1,
    cancellation_requested: false,
    execution_lease_token: null,
    execution_lease_expires_at: null,
    started_at: now,
    completed_at: null,
    error_info: null,
    created_at: now,
    updated_at: now,
  });

  const seedArtifact = (id = crypto.randomUUID(), filename = "temp.md"): ArtifactRecord => {
    const path = `owners/${OWNER_A}/runs/${RUN_ID}/${id}-${filename}`;
    storage.set(path, new TextEncoder().encode("# Temp\nDisposable content"));
    const art: ArtifactRecord = {
      id,
      owner_id: OWNER_A,
      run_id: RUN_ID,
      file_name: filename,
      file_format: "md",
      mime_type: "text/markdown",
      storage_reference: path,
      file_size: 26,
      status: "ready",
      created_at: now,
    };
    artifacts.push(art);
    return art;
  };

  const client = {
    from(table: string) {
      const filters: Array<{ col: string; val: unknown }> = [];
      let updatePayload: Record<string, unknown> | null = null;
      const exec = async () => {
        const list =
          table === "approvals"
            ? approvals
            : table === "artifacts"
              ? artifacts
              : table === "runs"
                ? runs
                : [];
        if (updatePayload) {
          const out: unknown[] = [];
          for (const raw of list as unknown as Array<Record<string, unknown>>) {
            if (filters.every((f) => raw[f.col] === f.val)) {
              Object.assign(raw, updatePayload);
              out.push({ ...raw });
            }
          }
          return { data: out, error: null };
        }
        const matched = (list as unknown as Array<Record<string, unknown>>).filter((r) =>
          filters.every((f) => r[f.col] === f.val)
        );
        return { data: matched, error: null };
      };
      const b = {
        select: () => b,
        update: (p: Record<string, unknown>) => {
          updatePayload = p;
          return b;
        },
        eq: (col: string, val: unknown) => {
          filters.push({ col, val });
          return b;
        },
        order: () => b,
        single: async () => {
          const r = await exec();
          const row = (r.data as unknown[])[0];
          return row ? { data: row, error: null } : { data: null, error: { code: "PGRST116" } };
        },
        maybeSingle: async () => {
          const r = await exec();
          return { data: (r.data as unknown[])[0] ?? null, error: null };
        },
        then: <T1, T2>(
          onf?: ((v: { data: unknown; error: null }) => T1 | PromiseLike<T1>) | null,
          onr?: ((e: unknown) => T2 | PromiseLike<T2>) | null
        ) => exec().then(onf, onr),
      };
      return b;
    },
    storage: {
      from: () => ({
        async download(path: string) {
          const found = storage.get(path);
          if (!found) return { data: null, error: { message: "Not found" } };
          return {
            data: { arrayBuffer: async () => found.buffer },
            error: null,
          };
        },
        async remove(paths: string[]) {
          for (const p of paths) storage.delete(p);
          return { data: paths, error: null };
        },
      }),
    },
    async rpc(fnName: string, args: Record<string, unknown>) {
      if (fnName === "create_or_get_pending_approval") {
        for (const a of approvals) {
          if (a.status === "pending" && new Date(a.expires_at).getTime() <= Date.now()) {
            a.status = "expired";
          }
        }
        const existing = approvals.find(
          (a) =>
            a.run_id === args.p_run_id &&
            a.owner_id === args.p_owner_id &&
            (a.idempotency_key === args.p_idempotency_key ||
              (a.action_hash === args.p_action_hash && a.status === "pending"))
        );
        if (existing) {
          return { data: { created: false, approval: { ...existing } }, error: null };
        }
        const created: ApprovalRecord = {
          id: crypto.randomUUID(),
          owner_id: String(args.p_owner_id),
          run_id: String(args.p_run_id),
          protected_action: String(args.p_protected_action),
          target_resource: String(args.p_target_resource),
          action_payload: args.p_action_payload as Record<string, unknown>,
          action_hash: String(args.p_action_hash),
          status: "pending",
          expires_at: new Date(Date.now() + Number(args.p_ttl_seconds ?? 900) * 1000).toISOString(),
          decided_at: null,
          consumed_at: null,
          idempotency_key: String(args.p_idempotency_key),
          operation_id: null,
          decision_reason: null,
          execution_status: "not_started",
          execution_error: null,
          created_at: new Date().toISOString(),
        };
        approvals.push(created);
        events.push({ event_type: "approval_requested", metadata: { approvalId: created.id } });
        return { data: { created: true, approval: { ...created } }, error: null };
      }

      if (fnName === "decide_approval_atomic") {
        const app = approvals.find((a) => a.id === args.p_approval_id && a.owner_id === args.p_owner_id);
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
        events.push({
          event_type: app.status === "approved" ? "approval_granted" : "approval_rejected",
          metadata: { approvalId: app.id },
        });
        return { data: { ...app }, error: null };
      }

      if (fnName === "claim_approved_action_atomic") {
        const app = approvals.find((a) => a.id === args.p_approval_id && a.owner_id === args.p_owner_id);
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
        if (app.action_hash !== args.p_expected_action_hash || app.target_resource !== args.p_expected_target) {
          return { data: null, error: { message: "ACTION_BINDING_MISMATCH" } };
        }
        const op: OperationJournalRecord = {
          id: crypto.randomUUID(),
          owner_id: app.owner_id,
          run_id: app.run_id,
          step_sequence: 2,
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
          started_at: new Date().toISOString(),
          completed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        journal.push(op);
        app.status = "consumed";
        app.consumed_at = new Date().toISOString();
        app.execution_status = "started";
        app.operation_id = op.id;
        events.push({ event_type: "protected_action_started", metadata: { approvalId: app.id } });
        return { data: { approval: { ...app }, operation: { ...op } }, error: null };
      }

      if (fnName === "finalize_approved_action") {
        const app = approvals.find((a) => a.id === args.p_approval_id && a.owner_id === args.p_owner_id);
        if (!app) return { data: null, error: { message: "APPROVAL_NOT_FOUND" } };
        if (args.p_artifact_deleted && args.p_artifact_id) {
          const art = artifacts.find((a) => a.id === args.p_artifact_id);
          if (art) art.status = "deleted";
        }
        const op = journal.find((o) => o.id === args.p_operation_id);
        if (op) op.status = String(args.p_exec_status) as OperationJournalRecord["status"];
        app.execution_status = String(args.p_exec_status) as ApprovalRecord["execution_status"];
        events.push({
          event_type: app.execution_status === "succeeded" ? "protected_action_completed" : "protected_action_failed",
          metadata: { approvalId: app.id },
        });
        return { data: { ...app }, error: null };
      }

      throw new Error(`Unexpected RPC ${fnName}`);
    },
  } as unknown as SupabaseClient;

  return {
    client,
    storageService: new PrivateArtifactStorageService(client),
    approvals,
    journal,
    artifacts,
    storage,
    events,
    seedArtifact,
    definition: {
      id: AGENT_ID,
      ownerId: OWNER_A,
      name: "Approval Agent",
      description: "Deletes only when approved",
      instructions: "Follow approval rules.",
      knowledgeContext: {},
      modelConfig: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
      enabledTools: ["read_knowledge", "generate_report", "delete_artifact"],
      enabledSkills: [],
      outputFormat: { type: "markdown" },
      successCriteria: ["Done"],
      permissions: { allowDestructiveActions: false },
      resourceConfig: { maxSteps: 10, maxSearches: 5, maxWebpageReads: 5, maxToolExecutionMs: 60000, maxModelCalls: 12 },
      definitionVersion: 1,
    } satisfies AgentDefinition,
  };
}

describe("HumanApprovalEngine, Exact Action Binding & ProtectedActionExecutor", () => {
  it("creates deduplicated pending approval with deterministic canonical binding and rejects modified targets/hashes", async () => {
    const env = buildMockApprovalEnv();
    const art1 = env.seedArtifact();
    const art2 = env.seedArtifact();
    const engine = new HumanApprovalEngine();

    const r1 = await engine.requestProtectedActionApproval({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: env.definition,
      protectedAction: "delete_artifact",
      rawArguments: { reason: "Stale draft", artifactId: art1.id },
      idempotencySeed: "step2",
    });
    expect(r1.allowedToRequest).toBe(true);
    expect(r1.reusedExisting).toBe(false);
    expect(r1.approval?.status).toBe("pending");

    // Repeated proposal reuses existing pending request cleanly without duplicates
    const r2 = await engine.requestProtectedActionApproval({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: env.definition,
      protectedAction: "delete_artifact",
      rawArguments: { artifactId: art1.id, reason: "Stale draft" },
      idempotencySeed: "step2",
    });
    expect(r2.reusedExisting).toBe(true);
    expect(r2.approval?.id).toBe(r1.approval?.id);

    // Exact action binding detects target swap even on same approval
    const canonical = canonicalizeProtectedPayload("delete_artifact", {
      artifactId: art1.id,
      reason: "Stale draft",
    });
    const forgedHash = computeApprovalActionHash({
      ownerId: OWNER_A,
      runId: RUN_ID,
      protectedAction: "delete_artifact",
      targetResource: art2.id,
      canonicalPayload: { artifactId: art2.id, reason: "Stale draft" },
    });
    expect(forgedHash).not.toBe(r1.approval!.action_hash);

    expect(
      verifyExactApprovalBinding(r1.approval!, {
        ownerId: OWNER_A,
        targetResource: art2.id,
      }).valid
    ).toBe(false);

    // Submitting decision with tampered hash or wrong owner fails
    await expect(
      engine.submitApprovalDecision({
        client: env.client,
        ownerId: OWNER_B,
        approvalId: r1.approval!.id,
        decision: "approved",
        expectedActionHash: r1.approval!.action_hash,
      })
    ).rejects.toThrow(/not found/i);

    await expect(
      engine.submitApprovalDecision({
        client: env.client,
        ownerId: OWNER_A,
        approvalId: r1.approval!.id,
        decision: "approved",
        expectedActionHash: forgedHash,
      })
    ).rejects.toThrow(/mismatch/i);
    expect(canonical).toBeDefined();
  });

  it("preserves artifact on explicit rejection and blocks automatic re-requesting of the rejected action", async () => {
    const env = buildMockApprovalEnv();
    const art = env.seedArtifact();
    const engine = new HumanApprovalEngine();

    const req = await engine.requestProtectedActionApproval({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: env.definition,
      protectedAction: "delete_artifact",
      rawArguments: { artifactId: art.id, reason: "Remove temp" },
      idempotencySeed: "s2",
    });

    const rejected = await engine.submitApprovalDecision({
      client: env.client,
      ownerId: OWNER_A,
      approvalId: req.approval!.id,
      decision: "rejected",
      expectedActionHash: req.approval!.action_hash,
      reason: "Keep file for inspection.",
    });
    expect(rejected.status).toBe("rejected");
    expect(env.storage.has(art.storage_reference)).toBe(true);
    expect(env.artifacts[0].status).toBe("ready");

    // Re-requesting identical rejected action is blocked cleanly
    const blockedReplay = await engine.requestProtectedActionApproval({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: env.definition,
      protectedAction: "delete_artifact",
      rawArguments: { artifactId: art.id, reason: "Remove temp" },
      idempotencySeed: "s3",
    });
    expect(blockedReplay.allowedToRequest).toBe(false);
    expect(blockedReplay.blockCode).toBe("APPROVAL_PREVIOUSLY_REJECTED");
  });

  it("executes approved deletion genuinely once, prevents replay, blocks expiration, and checks session/origin when HTTP context supplied", async () => {
    const env = buildMockApprovalEnv();
    const art = env.seedArtifact();
    const engine = new HumanApprovalEngine();

    const req = await engine.requestProtectedActionApproval({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: env.definition,
      protectedAction: "delete_artifact",
      rawArguments: { artifactId: art.id, reason: "Approved cleanup" },
      idempotencySeed: "s2",
    });

    const badOriginReq = new Request("https://dynamic-agent-studio.vercel.app/api/approvals", {
      method: "POST",
      headers: { origin: "https://evil.example.com" },
    });
    await expect(
      engine.submitApprovalDecision({
        client: env.client,
        ownerId: OWNER_A,
        approvalId: req.approval!.id,
        decision: "approved",
        expectedActionHash: req.approval!.action_hash,
        httpRequest: badOriginReq,
      })
    ).rejects.toThrow(/origin/i);

    const { token } = await createSignedDemoSession({
      ownerId: OWNER_A,
      secret: "test-secret-with-more-than-thirty-two-bytes-1234",
    });
    process.env.DEMO_SESSION_SECRET = "test-secret-with-more-than-thirty-two-bytes-1234";
    const approved = await engine.submitApprovalDecision({
      client: env.client,
      ownerId: OWNER_A,
      approvalId: req.approval!.id,
      decision: "approved",
      expectedActionHash: req.approval!.action_hash,
      signedSessionToken: token,
    });
    expect(approved.status).toBe("approved");

    const execRes = await engine.executeApprovedAction({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      approvalId: approved.id,
      expectedActionHash: approved.action_hash,
      targetArtifactId: art.id,
    });
    expect(execRes.executed).toBe(true);
    expect(env.storage.has(art.storage_reference)).toBe(false);
    expect(env.artifacts[0].status).toBe("deleted");
    await expect(
      env.storageService.downloadArtifact(OWNER_A, art.id)
    ).rejects.toThrow(/not ready/i);

    // Consumed approval cannot be replayed
    await expect(
      engine.executeApprovedAction({
        client: env.client,
        artifactStorage: env.storageService,
        ownerId: OWNER_A,
        approvalId: approved.id,
        expectedActionHash: approved.action_hash,
        targetArtifactId: art.id,
      })
    ).rejects.toThrow(/consumed/i);

    // Expired approval rejection
    const art2 = env.seedArtifact();
    const expiredReq = await engine.requestProtectedActionApproval({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: env.definition,
      protectedAction: "delete_artifact",
      rawArguments: { artifactId: art2.id, reason: "Expired test" },
      idempotencySeed: "exp",
    });
    env.approvals.find((a) => a.id === expiredReq.approval!.id)!.expires_at = new Date(
      Date.now() - 10_000
    ).toISOString();
    await expect(
      engine.submitApprovalDecision({
        client: env.client,
        ownerId: OWNER_A,
        approvalId: expiredReq.approval!.id,
        decision: "approved",
        expectedActionHash: expiredReq.approval!.action_hash,
      })
    ).rejects.toThrow(/expired/i);
  });

  it("reconciles interrupted approved deletion safely without blind replay", async () => {
    const env = buildMockApprovalEnv();
    const artGone = env.seedArtifact(crypto.randomUUID(), "already-gone.md");
    const artStillHere = env.seedArtifact(crypto.randomUUID(), "still-present.md");
    const executor = new ProtectedActionExecutor();

    // Case 1: Storage object deleted before metadata finalized -> sync cleanly as succeeded
    env.storage.delete(artGone.storage_reference);
    const app1: ApprovalRecord = {
      id: crypto.randomUUID(),
      owner_id: OWNER_A,
      run_id: RUN_ID,
      protected_action: "delete_artifact",
      target_resource: artGone.id,
      action_payload: { artifactId: artGone.id, reason: "c" },
      action_hash: "h1",
      status: "consumed",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      decided_at: new Date().toISOString(),
      consumed_at: new Date().toISOString(),
      idempotency_key: "k1",
      operation_id: null,
      decision_reason: null,
      execution_status: "started",
      execution_error: null,
      created_at: new Date().toISOString(),
    };
    const op1: OperationJournalRecord = {
      id: crypto.randomUUID(),
      owner_id: OWNER_A,
      run_id: RUN_ID,
      step_sequence: 2,
      operation_key: "op1",
      operation_type: "approval_execution",
      tool_name: "delete_artifact",
      action_fingerprint: "h1",
      idempotency_key: "k1",
      status: "started",
      reserved_model_attempts: 0,
      reserved_tool_attempts: 0,
      reserved_searches: 0,
      reserved_webpage_reads: 0,
      artifact_id: artGone.id,
      evidence_count: 0,
      failure_info: null,
      metadata: { approvalId: app1.id },
      started_at: new Date().toISOString(),
      completed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    env.approvals.push(app1);
    env.journal.push(op1);

    const recGone = await executor.reconcileInterruptedApprovalOperation({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      approval: app1,
      journalOp: op1,
    });
    expect(recGone.reconciledStatus).toBe("succeeded");
    expect(recGone.requiresUserReview).toBe(false);
    expect(artGone.status).toBe("deleted");

    // Case 2: Storage object still exists -> mark outcome_unknown + require manual review instead of re-deleting blindly
    const app2: ApprovalRecord = {
      ...app1,
      id: crypto.randomUUID(),
      target_resource: artStillHere.id,
      action_hash: "h2",
      idempotency_key: "k2",
    };
    const op2: OperationJournalRecord = {
      ...op1,
      id: crypto.randomUUID(),
      operation_key: "op2",
      artifact_id: artStillHere.id,
      metadata: { approvalId: app2.id },
    };
    env.approvals.push(app2);
    env.journal.push(op2);

    const recPresent = await executor.reconcileInterruptedApprovalOperation({
      client: env.client,
      artifactStorage: env.storageService,
      ownerId: OWNER_A,
      approval: app2,
      journalOp: op2,
    });
    expect(recPresent.reconciledStatus).toBe("outcome_unknown");
    expect(recPresent.requiresUserReview).toBe(true);
    expect(env.storage.has(artStillHere.storage_reference)).toBe(true);
  });
});
