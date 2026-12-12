import type { RuntimeHarnessConfig } from "@/core/harness/configuration";
import type {
  AgentDefinition,
  BudgetLimits,
  RunTaskState,
  UsageCounters,
} from "@/core/harness/types";
import type { EvidenceRecord } from "@/types/evidence";

export const ADAPTATION_TRIGGERS = {
  CONTEXT_BUDGET_APPROACHING: "CONTEXT_BUDGET_APPROACHING",
  CONTEXT_DUPLICATION: "CONTEXT_DUPLICATION",
  LARGE_TOOL_OUTPUT: "LARGE_TOOL_OUTPUT",
  REPEATED_FAILED_ACTION: "REPEATED_FAILED_ACTION",
  NO_MEANINGFUL_PROGRESS: "NO_MEANINGFUL_PROGRESS",
  NEW_RELEVANT_EVIDENCE: "NEW_RELEVANT_EVIDENCE",
  MISSING_CONTEXT: "MISSING_CONTEXT",
  TOOL_UNAVAILABLE: "TOOL_UNAVAILABLE",
  INVALID_TOOL_ARGUMENTS: "INVALID_TOOL_ARGUMENTS",
  PLAN_STEP_BLOCKED: "PLAN_STEP_BLOCKED",
  SKILL_REQUIRED: "SKILL_REQUIRED",
  RESOURCE_LIMIT_APPROACHING: "RESOURCE_LIMIT_APPROACHING",
} as const;

export type AdaptationTrigger =
  (typeof ADAPTATION_TRIGGERS)[keyof typeof ADAPTATION_TRIGGERS];

export interface DetectedAdaptationTrigger {
  trigger: AdaptationTrigger;
  reason: string;
  metadata?: Record<string, unknown>;
}

export function evaluatePreDecisionTriggers(params: {
  definition: AgentDefinition;
  config: RuntimeHarnessConfig;
  taskState: RunTaskState;
  evidenceRecords: readonly EvidenceRecord[];
  limits: BudgetLimits;
  usage: UsageCounters;
}): DetectedAdaptationTrigger[] {
  const { definition, config, taskState, evidenceRecords, limits, usage } = params;
  const triggers: DetectedAdaptationTrigger[] = [];

  const hasSearchSuccess = taskState.observations.some(
    (o) => o.actionName === "web_search" && o.status === "completed"
  );
  const hasWebpageSuccess = taskState.observations.some(
    (o) => o.actionName === "read_webpage" && o.status === "completed"
  );

  if (
    hasSearchSuccess &&
    !hasWebpageSuccess &&
    config.executionStage === "discover" &&
    definition.enabledTools.includes("read_webpage")
  ) {
    triggers.push({
      trigger: ADAPTATION_TRIGGERS.NEW_RELEVANT_EVIDENCE,
      reason: "Search returned candidate sources; shifting tools toward webpage extraction.",
      metadata: { evidenceCount: evidenceRecords.length },
    });
  }

  if (
    hasWebpageSuccess &&
    (config.executionStage === "discover" || config.executionStage === "extract")
  ) {
    triggers.push({
      trigger: ADAPTATION_TRIGGERS.NEW_RELEVANT_EVIDENCE,
      reason: "Extracted webpage evidence available; shifting capabilities toward deliverable synthesis.",
      metadata: { evidenceCount: evidenceRecords.length },
    });
  }

  const hasReadKnowledgeCompleted = taskState.observations.some(
    (o) => o.actionName === "read_knowledge" && o.status === "completed"
  );
  if (
    Object.keys(definition.knowledgeContext).length > 0 &&
    !hasReadKnowledgeCompleted &&
    !config.activeTools.includes("read_knowledge") &&
    definition.enabledTools.includes("read_knowledge")
  ) {
    triggers.push({
      trigger: ADAPTATION_TRIGGERS.MISSING_CONTEXT,
      reason: "Authorized knowledge context has not been read; exposing read_knowledge.",
    });
  }

  const hasOversizedObservation = taskState.observations.some(
    (o) => (o.untrustedDataExcerpt?.length ?? 0) > 1200
  );
  if (hasOversizedObservation) {
    triggers.push({
      trigger: ADAPTATION_TRIGGERS.LARGE_TOOL_OUTPUT,
      reason: "Detected oversized tool output excerpt; compacting context deterministically.",
    });
  }

  const stepRatio = limits.maxSteps > 0 ? usage.stepsExecuted / limits.maxSteps : 0;
  const modelRatio =
    limits.maxModelCalls > 0 ? usage.modelCalls / limits.maxModelCalls : 0;
  if (stepRatio >= 0.8 || modelRatio >= 0.8) {
    triggers.push({
      trigger: ADAPTATION_TRIGGERS.RESOURCE_LIMIT_APPROACHING,
      reason: "Approaching execution step or model-call budget; prioritizing deliverable synthesis and compact context.",
      metadata: {
        stepsUsed: usage.stepsExecuted,
        maxSteps: limits.maxSteps,
        modelCalls: usage.modelCalls,
        maxModelCalls: limits.maxModelCalls,
      },
    });
  }

  return triggers;
}
