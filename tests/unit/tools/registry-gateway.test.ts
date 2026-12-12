import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolError } from "@/tools/errors";
import { ToolGateway } from "@/tools/gateway";
import { ToolRegistry } from "@/tools/registry";
import { createDefaultToolRegistry } from "@/tools/index";
import type { AgentTool, ToolExecutionContext } from "@/tools/types";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const RUN_A = "33333333-3333-4333-8333-333333333333";
const AGENT_A = "55555555-5555-4555-8555-555555555555";

function makeContext(
  overrides: Partial<ToolExecutionContext> = {}
): ToolExecutionContext {
  return {
    ownerId: OWNER_A,
    runId: RUN_A,
    agentConfig: {
      agentId: AGENT_A,
      enabledTools: [
        "web_search",
        "read_webpage",
        "read_knowledge",
        "generate_spreadsheet",
        "generate_report",
        "delete_artifact",
      ],
      instructions: "Test instructions",
    },
    currentStage: "execution",
    invocationId: "inv-test-1",
    ...overrides,
  };
}

describe("ToolRegistry and ToolGateway", () => {
  it("registers all 6 expected capabilities and rejects duplicate registrations", () => {
    const registry = createDefaultToolRegistry();
    expect(registry.listIds()).toEqual([
      "web_search",
      "read_webpage",
      "read_knowledge",
      "generate_spreadsheet",
      "generate_report",
      "delete_artifact",
    ]);

    expect(() =>
      registry.register({
        id: "web_search",
        name: "Duplicate",
        description: "Duplicate",
        inputSchema: z.object({}),
        outputSchema: z.object({}),
        riskLevel: "read",
        requiresApproval: false,
        async execute() {
          return { data: {} };
        },
      })
    ).toThrow(ToolError);

    // Destructive tools are excluded from autonomous model tool descriptions.
    const modelTools = registry.getModelToolDescriptions([
      "web_search",
      "delete_artifact",
    ]);
    expect(modelTools.map((t) => t.name)).toEqual(["web_search"]);
  });

  it("rejects unknown tools, invalid inputs, disabled tools, invalid owners, and stage mismatches", async () => {
    const gatedReadTool: AgentTool<{ value: string }, { echoed: string }> = {
      id: "gated_read",
      name: "Gated Read",
      description: "Read tool restricted to discovery stage",
      inputSchema: z.object({ value: z.string().min(2) }).strict(),
      outputSchema: z.object({ echoed: z.string() }).strict(),
      riskLevel: "read",
      requiresApproval: false,
      allowedStages: ["discovery"],
      async execute(input) {
        return { data: { echoed: input.value } };
      },
    };

    const registry = createDefaultToolRegistry().register(gatedReadTool);
    const gateway = new ToolGateway({ registry, baseBackoffMs: 10, randomFn: () => 0 });

    const unknownRes = await gateway.execute("missing_tool", {}, makeContext());
    expect(unknownRes.status).toBe("permanent_failure");
    expect(unknownRes.error?.code).toBe("TOOL_NOT_FOUND");

    const invalidInputRes = await gateway.execute(
      "gated_read",
      { value: "x" },
      makeContext({
        currentStage: "discovery",
        agentConfig: { agentId: AGENT_A, enabledTools: ["gated_read"] },
      })
    );
    expect(invalidInputRes.status).toBe("invalid_input");
    expect(invalidInputRes.error?.code).toBe("INVALID_TOOL_INPUT");

    const disabledRes = await gateway.execute(
      "gated_read",
      { value: "valid" },
      makeContext({
        currentStage: "discovery",
        agentConfig: { agentId: AGENT_A, enabledTools: [] },
      })
    );
    expect(disabledRes.status).toBe("permission_denied");
    expect(disabledRes.error?.code).toBe("TOOL_NOT_ALLOWED");

    const stageRes = await gateway.execute(
      "gated_read",
      { value: "valid" },
      makeContext({
        currentStage: "synthesis",
        agentConfig: { agentId: AGENT_A, enabledTools: ["gated_read"] },
      })
    );
    expect(stageRes.status).toBe("permission_denied");
    expect(stageRes.error?.code).toBe("PERMISSION_DENIED");

    const badOwnerRes = await gateway.execute(
      "gated_read",
      { value: "valid" },
      makeContext({ ownerId: "not-a-uuid" })
    );
    expect(badOwnerRes.status).toBe("permission_denied");
  });

  it("validates tool output schema and rejects destructive delete_artifact even if approved=true is spoofed", async () => {
    const brokenOutputTool: AgentTool<{ ok: boolean }, { count: number }> = {
      id: "broken_output_tool",
      name: "Broken Output",
      description: "Returns malformed output",
      inputSchema: z.object({ ok: z.boolean() }),
      outputSchema: z.object({ count: z.number() }).strict(),
      riskLevel: "read",
      requiresApproval: false,
      async execute() {
        return { data: { count: "not-a-number" } as unknown as { count: number } };
      },
    };

    const registry = createDefaultToolRegistry().register(brokenOutputTool);
    const gateway = new ToolGateway({ registry });

    const invalidOutRes = await gateway.execute(
      "broken_output_tool",
      { ok: true },
      makeContext({
        agentConfig: { agentId: AGENT_A, enabledTools: ["broken_output_tool"] },
      })
    );
    expect(invalidOutRes.status).toBe("invalid_output");
    expect(invalidOutRes.error?.code).toBe("INVALID_TOOL_OUTPUT");

    const deleteRes = await gateway.execute(
      "delete_artifact",
      {
        artifactId: "99999999-9999-4999-8999-999999999999",
        approved: true,
      },
      makeContext()
    );
    // Rejects extra spoofed field OR blocks destructive tool with approval_required.
    expect(["invalid_input", "approval_required"]).toContain(deleteRes.status);

    const validShapeDeleteRes = await gateway.execute(
      "delete_artifact",
      { artifactId: "99999999-9999-4999-8999-999999999999" },
      makeContext()
    );
    expect(validShapeDeleteRes.status).toBe("approval_required");
    expect(validShapeDeleteRes.error?.code).toBe("APPROVAL_REQUIRED");
  });

  it("enforces bounded retries (max 1 for read, 0 for write), timeouts, and cancellation", async () => {
    let readAttempts = 0;
    const transientReadTool: AgentTool<{ q: string }, { ok: boolean }> = {
      id: "transient_read",
      name: "Transient Read",
      description: "Fails once then succeeds",
      inputSchema: z.object({ q: z.string() }),
      outputSchema: z.object({ ok: z.boolean() }),
      riskLevel: "read",
      requiresApproval: false,
      async execute() {
        readAttempts += 1;
        if (readAttempts === 1) {
          throw Object.assign(new Error("Service unavailable"), { status: 503 });
        }
        return { data: { ok: true } };
      },
    };

    let writeAttempts = 0;
    const transientWriteTool: AgentTool<{ q: string }, { ok: boolean }> = {
      id: "transient_write",
      name: "Transient Write",
      description: "Write tool must never auto-retry",
      inputSchema: z.object({ q: z.string() }),
      outputSchema: z.object({ ok: z.boolean() }),
      riskLevel: "write",
      requiresApproval: false,
      async execute() {
        writeAttempts += 1;
        throw Object.assign(new Error("Service unavailable"), { status: 503 });
      },
    };

    const slowTool: AgentTool<{ q: string }, { ok: boolean }> = {
      id: "slow_tool",
      name: "Slow Tool",
      description: "Sleeps until aborted",
      inputSchema: z.object({ q: z.string() }),
      outputSchema: z.object({ ok: z.boolean() }),
      riskLevel: "read",
      requiresApproval: false,
      async execute(_input, ctx) {
        return new Promise((_resolve, reject) => {
          ctx.abortSignal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      },
    };

    const registry = new ToolRegistry()
      .register(transientReadTool)
      .register(transientWriteTool)
      .register(slowTool);

    const gateway = new ToolGateway({
      registry,
      baseBackoffMs: 15,
      randomFn: () => 0,
    });

    const ctx = makeContext({
      agentConfig: {
        agentId: AGENT_A,
        enabledTools: ["transient_read", "transient_write", "slow_tool"],
      },
    });

    const readRes = await gateway.execute("transient_read", { q: "hi" }, ctx);
    expect(readRes.status).toBe("success");
    expect(readRes.attemptCount).toBe(2);

    const writeRes = await gateway.execute("transient_write", { q: "hi" }, ctx);
    expect(writeRes.status).toBe("temporary_failure");
    expect(writeRes.attemptCount).toBe(1);
    expect(writeAttempts).toBe(1);

    const timeoutRes = await gateway.execute(
      "slow_tool",
      { q: "hi" },
      { ...ctx, timeoutMs: 110 }
    );
    expect(timeoutRes.status).toBe("timeout");
    expect(timeoutRes.error?.code).toBe("TOOL_TIMEOUT");

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const cancelRes = await gateway.execute(
      "slow_tool",
      { q: "hi" },
      { ...ctx, timeoutMs: 5000, abortSignal: controller.signal }
    );
    expect(cancelRes.status).toBe("cancelled");
    expect(cancelRes.error?.code).toBe("TOOL_CANCELLED");
  });
});
