import type { RuntimeHarnessConfig } from "@/core/harness/configuration";
import { buildRunEvent, type PendingRunEvent } from "@/core/telemetry/events";

export interface ContextHealthSummaryMetadata {
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  actualInputTokens: number | null;
  removedDuplicateObservations: number;
  compactedObservationCount: number;
  retainedObservationCount: number;
  selectedEvidenceCount: number;
  contextCompactionCount: number;
  reductionPercentage: number;
}

export function buildHarnessCompiledEvent(
  config: RuntimeHarnessConfig
): PendingRunEvent {
  return buildRunEvent(
    "harness_compiled",
    `Compiled dynamic harness configuration v${config.version} (${config.strategy}, stage=${config.executionStage}).`,
    {
      version: config.version,
      strategy: config.strategy,
      executionStage: config.executionStage,
      activeTools: config.activeTools,
      activeSkills: config.activeSkills,
      targetTokens: config.contextPolicy.targetTokens,
      verificationRequirements: config.verificationRequirements,
    }
  );
}

export function buildHarnessReconfiguredEvent(params: {
  previousVersion: number;
  newVersion: number;
  trigger: string;
  changes: Record<string, { before: unknown; after: unknown }>;
  reason: string;
  evidenceRefCount?: number;
}): PendingRunEvent {
  return buildRunEvent("harness_reconfigured", params.reason, {
    previousVersion: params.previousVersion,
    newVersion: params.newVersion,
    trigger: params.trigger,
    changes: params.changes,
    evidenceRefCount: params.evidenceRefCount ?? 0,
    reconfiguredAt: new Date().toISOString(),
  });
}

export function buildToolsetChangedEvent(params: {
  previousTools: string[];
  newTools: string[];
  trigger: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("toolset_changed", params.reason, {
    trigger: params.trigger,
    previousTools: params.previousTools,
    newTools: params.newTools,
  });
}

export function buildSkillActivationEvent(params: {
  action: "activated" | "deactivated";
  skillId: string;
  trigger: string;
}): PendingRunEvent {
  return buildRunEvent(
    params.action === "activated" ? "skill_activated" : "skill_deactivated",
    `Skill "${params.skillId}" ${params.action} (${params.trigger}).`,
    {
      skillId: params.skillId,
      trigger: params.trigger,
    }
  );
}

export function buildContextOptimizedEvent(
  metrics: ContextHealthSummaryMetadata
): PendingRunEvent {
  return buildRunEvent(
    "context_optimized",
    `Context compacted from ~${metrics.estimatedTokensBefore} to ~${metrics.estimatedTokensAfter} estimated tokens (${metrics.reductionPercentage}% reduction).`,
    { ...metrics }
  );
}

export function buildContextBudgetWarningEvent(params: {
  estimatedTokens: number;
  targetTokens: number;
  protectedOverflow: boolean;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("context_budget_warning", params.reason, {
    estimatedTokens: params.estimatedTokens,
    targetTokens: params.targetTokens,
    protectedOverflow: params.protectedOverflow,
  });
}

export function buildLoopDetectedEvent(params: {
  kind: "repeated_failed_action" | "duplicate_no_progress" | "repeated_completion_rejection";
  actionName: string;
  fingerprint: string;
  occurrences: number;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("loop_detected", params.reason, {
    kind: params.kind,
    actionName: params.actionName,
    fingerprint: params.fingerprint,
    occurrences: params.occurrences,
  });
}

export function buildRepeatedActionBlockedEvent(params: {
  actionName: string;
  fingerprint: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("repeated_action_blocked", params.reason, {
    actionName: params.actionName,
    fingerprint: params.fingerprint,
  });
}

export function buildProgressStalledEvent(params: {
  consecutiveNoProgressSteps: number;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("progress_stalled", params.reason, {
    consecutiveNoProgressSteps: params.consecutiveNoProgressSteps,
  });
}

export function buildReplanRequestedEvent(params: {
  trigger: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("replan_requested", params.reason, {
    trigger: params.trigger,
  });
}

export function buildPlanRevisedEvent(params: {
  reason: string;
  previousStepCount: number;
  revisedStepCount: number;
  usedModel: boolean;
}): PendingRunEvent {
  return buildRunEvent("plan_revised", params.reason, {
    previousStepCount: params.previousStepCount,
    revisedStepCount: params.revisedStepCount,
    usedModel: params.usedModel,
  });
}

export function buildAdaptationOutcomeEvent(params: {
  applied: boolean;
  trigger: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent(
    params.applied ? "adaptation_applied" : "adaptation_failed",
    params.reason,
    { trigger: params.trigger }
  );
}
