import "server-only";
import { z } from "zod";
import { classifyToolRisk } from "@/core/safety/risk-classifier";
import { checkArgumentsSafetyPolicy } from "@/core/safety/policies";
import {
  ToolError,
  mapToolErrorToResultStatus,
  normalizeToolError,
} from "@/tools/errors";
import { ToolRegistry } from "@/tools/registry";
import { executeToolWithResilience } from "@/tools/resilience";
import type {
  AgentTool,
  ToolExecutionContext,
  ToolResult,
} from "@/tools/types";

const uuidSchema = z.string().uuid();

export interface ToolGatewayOptions {
  registry: ToolRegistry;
  baseBackoffMs?: number;
  randomFn?: () => number;
}

export class ToolGateway {
  private readonly registry: ToolRegistry;
  private readonly baseBackoffMs?: number;
  private readonly randomFn?: () => number;

  constructor(options: ToolGatewayOptions) {
    this.registry = options.registry;
    this.baseBackoffMs = options.baseBackoffMs;
    this.randomFn = options.randomFn;
  }

  getRegistry(): ToolRegistry {
    return this.registry;
  }

  async execute<TOutput = unknown>(
    toolId: string,
    rawInput: unknown,
    context: ToolExecutionContext
  ): Promise<ToolResult<TOutput>> {
    const startedAt = performance.now();
    let attemptCount = 0;
    const invocationId =
      context.invocationId && context.invocationId.trim().length > 0
        ? context.invocationId.trim()
        : crypto.randomUUID();

    try {
      // 1. Validate trusted server-side context identifiers.
      const ownerParsed = uuidSchema.safeParse(context.ownerId);
      const runParsed = uuidSchema.safeParse(context.runId);
      if (!ownerParsed.success || !runParsed.success) {
        throw new ToolError({
          code: "PERMISSION_DENIED",
          message: "Trusted ownerId and runId UUIDs are required for tool execution.",
          retryable: false,
          toolId,
          invocationId,
        });
      }

      // 2. Check tool registration.
      const tool: AgentTool<unknown, unknown> = this.registry.get(
        toolId,
        invocationId
      );

      // 3. Validate input schema and safety policy boundaries.
      const inputCheck = tool.inputSchema.safeParse(rawInput);
      if (!inputCheck.success) {
        const issues = inputCheck.error.issues
          .slice(0, 3)
          .map(
            (issue) =>
              `${issue.path.join(".") || "input"}: ${issue.message}`
          )
          .join("; ");
        throw new ToolError({
          code: "INVALID_TOOL_INPUT",
          message: `Invalid arguments for tool "${tool.id}": ${issues}`,
          retryable: false,
          toolId: tool.id,
          invocationId,
        });
      }

      if (typeof rawInput === "object" && rawInput !== null && !Array.isArray(rawInput)) {
        const policyCheck = checkArgumentsSafetyPolicy({
          toolId: tool.id,
          argumentsObj: rawInput as Record<string, unknown>,
          trustedOwnerId: context.ownerId,
        });
        if (!policyCheck.allowed) {
          throw new ToolError({
            code: "PERMISSION_DENIED",
            message: policyCheck.reason ?? "Tool arguments violated platform safety policy.",
            retryable: false,
            toolId: tool.id,
            invocationId,
          });
        }
      }

      // 4. Check agent tool permissions (never trust model assertions).
      if (!context.agentConfig.enabledTools.includes(tool.id)) {
        throw new ToolError({
          code: "TOOL_NOT_ALLOWED",
          message: `Tool "${tool.id}" is not enabled for this agent.`,
          retryable: false,
          toolId: tool.id,
          invocationId,
        });
      }

      // 5. Check stage-specific permissions.
      if (
        tool.allowedStages &&
        tool.allowedStages.length > 0 &&
        !tool.allowedStages.includes(context.currentStage)
      ) {
        throw new ToolError({
          code: "PERMISSION_DENIED",
          message: `Tool "${tool.id}" is not permitted in stage "${context.currentStage}".`,
          retryable: false,
          toolId: tool.id,
          invocationId,
        });
      }

      // 6. Check immutable Safety Kernel risk classification & destructive/approval gate.
      const immutableRisk = classifyToolRisk(tool.id, tool.riskLevel);
      if (
        immutableRisk === "destructive" ||
        tool.riskLevel === "destructive" ||
        tool.requiresApproval
      ) {
        throw new ToolError({
          code: "APPROVAL_REQUIRED",
          message: `Tool "${tool.id}" requires explicit human approval and is disabled for autonomous execution.`,
          retryable: false,
          toolId: tool.id,
          invocationId,
        });
      }

      // 7. Apply bounded timeout, cancellation, and retry policy.
      const resilient = await executeToolWithResilience(
        async ({ remainingMs, signal }) =>
          tool.execute(inputCheck.data, {
            ...context,
            invocationId,
            abortSignal: signal,
            timeoutMs: remainingMs,
          }),
        {
          toolId: tool.id,
          invocationId,
          riskLevel: tool.riskLevel,
          timeoutMs: context.timeoutMs,
          callerSignal: context.abortSignal,
          baseBackoffMs: this.baseBackoffMs,
          randomFn: this.randomFn,
          onAttempt: (n) => {
            attemptCount = n;
          },
        }
      );

      // 8. Validate output schema strictly.
      const outputCheck = tool.outputSchema.safeParse(resilient.result.data);
      if (!outputCheck.success) {
        throw new ToolError({
          code: "INVALID_TOOL_OUTPUT",
          message: `Tool "${tool.id}" returned output that failed schema validation.`,
          retryable: false,
          toolId: tool.id,
          invocationId,
        });
      }

      return {
        toolId: tool.id,
        invocationId,
        status: "success",
        data: outputCheck.data as TOutput,
        durationMs: resilient.durationMs,
        attemptCount: resilient.attemptCount,
        error: null,
        evidenceReferences: resilient.result.evidenceReferences ?? [],
        metadata: {
          riskLevel: tool.riskLevel,
          ...(resilient.result.metadata ?? {}),
        },
      };
    } catch (rawError) {
      const normalized = normalizeToolError(rawError, {
        toolId,
        invocationId,
      });
      return {
        toolId,
        invocationId,
        status: mapToolErrorToResultStatus(normalized.code),
        data: null,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        attemptCount,
        error: {
          code: normalized.code,
          message: normalized.message,
          retryable: normalized.retryable,
          toolId: normalized.toolId,
          invocationId: normalized.invocationId,
          retryAfterMs: normalized.retryAfterMs,
        },
        evidenceReferences: [],
        metadata: {},
      };
    }
  }
}
