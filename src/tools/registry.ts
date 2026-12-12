import "server-only";
import { zodSchemaToProviderJsonSchema } from "@/providers/schemas";
import { ToolError } from "@/tools/errors";
import type { AgentTool, ToolMetadataDescriptor } from "@/tools/types";

export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool<unknown, unknown>>();

  register<TInput, TOutput>(tool: AgentTool<TInput, TOutput>): this {
    if (this.tools.has(tool.id)) {
      throw new ToolError({
        code: "CONFIGURATION_ERROR",
        message: `Duplicate tool registration rejected for "${tool.id}".`,
        retryable: false,
        toolId: tool.id,
        invocationId: "tool-registry",
      });
    }

    this.tools.set(tool.id, tool as AgentTool<unknown, unknown>);
    return this;
  }

  has(toolId: string): boolean {
    return this.tools.has(toolId);
  }

  get(
    toolId: string,
    invocationId: string = "tool-registry"
  ): AgentTool<unknown, unknown> {
    const tool = this.tools.get(toolId);
    if (!tool) {
      throw new ToolError({
        code: "TOOL_NOT_FOUND",
        message: `Tool "${toolId}" is not registered.`,
        retryable: false,
        toolId,
        invocationId,
      });
    }
    return tool;
  }

  listIds(): string[] {
    return Array.from(this.tools.keys());
  }

  listMetadata(enabledToolIds?: readonly string[]): ToolMetadataDescriptor[] {
    const enabledSet = enabledToolIds ? new Set(enabledToolIds) : null;
    const descriptors: ToolMetadataDescriptor[] = [];

    for (const tool of this.tools.values()) {
      if (enabledSet && !enabledSet.has(tool.id)) {
        continue;
      }
      descriptors.push({
        id: tool.id,
        name: tool.name,
        description: tool.description,
        riskLevel: tool.riskLevel,
        requiresApproval: tool.requiresApproval,
        allowedStages: tool.allowedStages ?? null,
        inputJsonSchema: zodSchemaToProviderJsonSchema(
          tool.inputSchema,
          "gemini",
          `tool-schema-${tool.id}`,
          { io: "input" }
        ),
      });
    }

    return descriptors;
  }

  getModelToolDescriptions(
    enabledToolIds: readonly string[]
  ): Array<{
    name: string;
    description: string;
    parametersJsonSchema: Record<string, unknown>;
    riskLevel: "read" | "write" | "destructive";
    requiresApproval: boolean;
  }> {
    return this.listMetadata(enabledToolIds)
      // Destructive tools are unavailable for autonomous model selection until approval lifecycle exists.
      .filter((meta) => meta.riskLevel !== "destructive" && !meta.requiresApproval)
      .map((meta) => ({
        name: meta.id,
        description: meta.description,
        parametersJsonSchema: meta.inputJsonSchema,
        riskLevel: meta.riskLevel,
        requiresApproval: meta.requiresApproval,
      }));
  }
}
