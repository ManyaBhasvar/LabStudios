import type { HarnessExecutionStage } from "@/core/harness/configuration";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import {
  type AutonomousToolId,
  getPermittedAutonomousTools,
  selectStageTools,
} from "@/core/capabilities/tool-selector";
import type { ToolRegistry } from "@/tools/registry";

export interface CapabilityExpansionResult {
  allowed: boolean;
  expandedTools: AutonomousToolId[];
  reason: string;
}

export function determineExecutionStageForState(params: {
  definition: AgentDefinition;
  taskState: RunTaskState;
}): HarnessExecutionStage {
  const { definition, taskState } = params;
  const enabledSet = new Set(definition.enabledTools);

  if (taskState.generatedArtifactIds.length > 0) {
    return "verify";
  }

  const hasWebSearch = enabledSet.has("web_search");
  const hasReadWebpage = enabledSet.has("read_webpage");

  const hasSearchSuccess = taskState.observations.some(
    (o) => o.actionName === "web_search" && o.status === "completed"
  );
  const hasWebpageReadSuccess = taskState.observations.some(
    (o) => o.actionName === "read_webpage" && o.status === "completed"
  );
  const failedSearchCount = taskState.observations.filter(
    (o) => o.actionName === "web_search" && o.status === "failed"
  ).length;

  // If discovery returned search results and webpage reader is enabled, transition to extract
  if (hasSearchSuccess && hasReadWebpage && !hasWebpageReadSuccess) {
    return "extract";
  }

  // If research yielded extracted sources (or only search ran and read_webpage isn't enabled), synthesize deliverable
  if (hasWebpageReadSuccess || (hasSearchSuccess && !hasReadWebpage)) {
    return "synthesize";
  }

  // Custom agent without web research tools goes straight to synthesize
  if (!hasWebSearch && !hasReadWebpage) {
    return "synthesize";
  }

  // Fallback to synthesize if discovery failed repeatedly and deliverable generation exists
  if (
    failedSearchCount >= 2 &&
    (enabledSet.has("generate_spreadsheet") || enabledSet.has("generate_report"))
  ) {
    return "synthesize";
  }

  return "discover";
}

export class CapabilityEngine {
  selectActiveTools(params: {
    definition: AgentDefinition;
    registry: ToolRegistry;
    executionStage: HarnessExecutionStage;
    taskState: RunTaskState;
  }): AutonomousToolId[] {
    return selectStageTools(params);
  }

  evaluateToolExpansion(params: {
    requestedToolId: string;
    currentActiveTools: readonly AutonomousToolId[];
    definition: AgentDefinition;
    registry: ToolRegistry;
  }): CapabilityExpansionResult {
    const { requestedToolId, currentActiveTools, definition, registry } = params;

    if (!registry.has(requestedToolId)) {
      return {
        allowed: false,
        expandedTools: [...currentActiveTools],
        reason: `Tool "${requestedToolId}" is not registered in the platform ToolRegistry.`,
      };
    }

    const tool = registry.get(requestedToolId);
    if (tool.riskLevel === "destructive" || tool.requiresApproval) {
      return {
        allowed: false,
        expandedTools: [...currentActiveTools],
        reason: `Tool "${requestedToolId}" is destructive or approval-gated and cannot be autonomously activated.`,
      };
    }

    const permitted = getPermittedAutonomousTools(definition, registry);
    if (!(permitted as readonly string[]).includes(requestedToolId)) {
      return {
        allowed: false,
        expandedTools: [...currentActiveTools],
        reason: `Tool "${requestedToolId}" is not authorized in the immutable agent snapshot.`,
      };
    }

    const typedToolId = requestedToolId as AutonomousToolId;
    if (currentActiveTools.includes(typedToolId)) {
      return {
        allowed: true,
        expandedTools: [...currentActiveTools],
        reason: `Tool "${requestedToolId}" is already active.`,
      };
    }

    return {
      allowed: true,
      expandedTools: [...currentActiveTools, typedToolId],
      reason: `Justified capability expansion: activated authorized tool "${requestedToolId}".`,
    };
  }
}
