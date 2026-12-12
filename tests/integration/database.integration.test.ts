import { describe, expect, it } from "vitest";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createPublicSupabaseClient } from "@/lib/supabase/public";
import { checkInfrastructureHealth } from "@/lib/database/health";
import {
  createAgentForOwner,
  deleteAgentForOwner,
  getAgentForOwner,
  updateAgentForOwner,
} from "@/lib/database/agents";
import {
  appendRunEventForOwner,
  appendRunStepForOwner,
  createRunForOwner,
  getRunForOwner,
} from "@/lib/database/runs";

describe("Supabase database integration", () => {
  it("reports healthy infrastructure across all 8 required tables", async () => {
    const health = await checkInfrastructureHealth({ timeoutMs: 8000 });
    expect(health).toMatchObject({
      status: "healthy",
      database: "connected",
      schema: "ready",
    });
  });

  it("enforces owner isolation, FK integrity, unique sequences, immutable snapshots, and RLS denial", async () => {
    const serverClient = createServerSupabaseClient();
    const publicClient = createPublicSupabaseClient();

    const ownerA = crypto.randomUUID();
    const ownerB = crypto.randomUUID();

    // 1. Direct unauthorized browser-role (publishable key) access must be blocked.
    const { data: anonData, error: anonError } = await publicClient
      .from("agents")
      .select("id")
      .limit(1);
    expect(anonError).not.toBeNull();
    expect(anonData).toBeNull();

    // 2. Create disposable agent under ownerA.
    const agent = await createAgentForOwner(serverClient, ownerA, {
      name: "Integration Test Agent",
      description: "Temporary agent for Checkpoint 02 integration suite",
      instructions: "Verify database contracts",
    });

    try {
      // 3. Owner retrieval and cross-owner isolation.
      const ownRead = await getAgentForOwner(serverClient, ownerA, agent.id);
      expect(ownRead?.id).toBe(agent.id);

      const crossOwnerRead = await getAgentForOwner(
        serverClient,
        ownerB,
        agent.id
      );
      expect(crossOwnerRead).toBeNull();

      // 4. Foreign key / ownership consistency validation on runs.
      const { error: crossOwnerRunFkErr } = await serverClient
        .from("runs")
        .insert({
          owner_id: ownerB,
          agent_id: agent.id,
          agent_definition_snapshot: { id: agent.id },
          user_request: "Cross-owner FK violation check",
        });
      expect(crossOwnerRunFkErr).not.toBeNull();

      // 5. Create run and verify immutable agent_definition_snapshot even after agent update.
      const run = await createRunForOwner(serverClient, ownerA, {
        agent_id: agent.id,
        user_request: "Run snapshot immutability check",
      });

      await updateAgentForOwner(serverClient, ownerA, agent.id, {
        name: "Updated Integration Agent Name",
        definition_version: 2,
      });

      const reloadedRun = await getRunForOwner(serverClient, ownerA, run.id);
      expect(reloadedRun?.agent_definition_snapshot).toMatchObject({
        name: "Integration Test Agent",
        definition_version: 1,
      });

      // DB trigger also rejects direct snapshot mutation on runs.
      const { error: snapshotMutationErr } = await serverClient
        .from("runs")
        .update({
          agent_definition_snapshot: { tampered: true },
        })
        .eq("id", run.id);
      expect(snapshotMutationErr).not.toBeNull();

      // 6. Unique run_steps sequence constraint.
      await appendRunStepForOwner(serverClient, ownerA, {
        run_id: run.id,
        step_sequence: 1,
        action_name: "inspect_source",
      });
      await expect(
        appendRunStepForOwner(serverClient, ownerA, {
          run_id: run.id,
          step_sequence: 1,
          action_name: "duplicate_step",
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // 7. Unique run_events sequence constraint.
      await appendRunEventForOwner(serverClient, ownerA, {
        run_id: run.id,
        event_sequence: 1,
        event_type: "run_initialized",
        message: "Run initialized",
      });
      await expect(
        appendRunEventForOwner(serverClient, ownerA, {
          run_id: run.id,
          event_sequence: 1,
          event_type: "duplicate_event",
          message: "Duplicate",
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
    } finally {
      // Clean up only the disposable test record (cascades runs, steps, events).
      await deleteAgentForOwner(serverClient, ownerA, agent.id);
    }
  });
});
