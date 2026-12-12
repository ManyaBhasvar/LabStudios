import type { HarnessExecutionStage } from "@/core/harness/configuration";
import { SUPPORTED_AUTONOMOUS_TOOLS } from "@/core/harness/schemas";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { ToolRegistry } from "@/tools/registry";

export type AutonomousToolId = (typeof SUPPORTED_AUTONOMOUS_TOOLS)[number];

export interface ToolSelectionParams {
  definition: AgentDefinition;
  registry: ToolRegistry;
  executionStage: HarnessExecutionStage;
  taskState: RunTaskState;
}

export function getPermittedAutonomousTools(
  definition: AgentDefinition,
  registry: ToolRegistry
): AutonomousToolId[] {
  const result: AutonomousToolId[] = [];
  for (const toolId of definition.enabledTools) {
    if (!registry.has(toolId)) {
      continue;
    }
    const tool = registry.get(toolId);
    if (tool.riskLevel === "destructive" || tool.requiresApproval) {
      continue;
    }
    if ((SUPPORTED_AUTONOMOUS_TOOLS as readonly string[]).includes(toolId)) {
      result.push(toolId as AutonomousToolId);
    }
  }
  return result;
}

export function selectStageTools(
  params: ToolSelectionParams
): AutonomousToolId[] {
  const { definition, registry, executionStage, taskState } = params;
  const permitted = getPermittedAutonomousTools(definition, registry);
  const permittedSet = new Set<AutonomousToolId>(permitted);

  const hasReadKnowledgeCompleted = taskState.observations.some(
    (o) => o.actionName === "read_knowledge" && o.status === "completed"
  );
  const hasKnowledgeToRead =
    Object.keys(definition.knowledgeContext).length > 0 &&
    !hasReadKnowledgeCompleted &&
    permittedSet.has("read_knowledge");

  const hasAnySearchOrExtract = taskState.observations.some(
    (o) =>
      (o.actionName === "web_search" || o.actionName === "read_webpage") &&
      o.status === "completed"
  );

  const selected = new Set<AutonomousToolId>();

  if (executionStage === "discover") {
    if (hasKnowledgeToRead) {
      selected.add("read_knowledge");
    }
    if (permittedSet.has("web_search")) {
      selected.add("web_search");
    }
    // If no research tools are permitted at all, expose permitted deliverable tools immediately.
    if (!permittedSet.has("web_search") && !permittedSet.has("read_webpage")) {
      for (const id of permitted) {
        selected.add(id);
      }
    }
  } else if (executionStage === "extract") {
    if (hasKnowledgeToRead) {
      selected.add("read_knowledge");
    }
    if (permittedSet.has("read_webpage")) {
      selected.add("read_webpage");
    }
    if (permittedSet.has("web_search")) {
      selected.add("web_search");
    }
  } else if (executionStage === "synthesize") {
    if (definition.outputFormat.type === "spreadsheet" && permittedSet.has("generate_spreadsheet")) {
      selected.add("generate_spreadsheet");
    }
    if (definition.outputFormat.type === "markdown" && permittedSet.has("generate_report")) {
      selected.add("generate_report");
    }
    // Allow fallback to secondary synthesis/extract tools if needed when primary deliverable or extract missing.
    if (selected.size === 0) {
      if (permittedSet.has("generate_spreadsheet")) selected.add("generate_spreadsheet");
      if (permittedSet.has("generate_report")) selected.add("generate_report");
    }
    if (permittedSet.has("read_webpage") && !hasAnySearchOrExtract) {
      selected.add("read_webpage");
    }
    if (hasKnowledgeToRead) {
      selected.add("read_knowledge");
    }
  } else {
    // verify stage: allow verification reads/knowledge + deliverable regeneration if completion rejected
    if (permittedSet.has("read_webpage")) selected.add("read_webpage");
    if (permittedSet.has("read_knowledge")) selected.add("read_knowledge");
    if (definition.outputFormat.type === "spreadsheet" && permittedSet.has("generate_spreadsheet")) {
      selected.add("generate_spreadsheet");
    }
    if (definition.outputFormat.type === "markdown" && permittedSet.has("generate_report")) {
      selected.add("generate_report");
    }
  }

  // Ensure non-empty if any autonomous tool is permitted and stage rules yielded 0
  if (selected.size === 0 && permitted.length > 0) {
    for (const toolId of permitted) {
      selected.add(toolId);
    }
  }

  return Array.from(selected);
}
