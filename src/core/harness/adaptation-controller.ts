import {
  CapabilityEngine,
  determineExecutionStageForState,
} from "@/core/capabilities/capability-engine";
import type { AutonomousToolId } from "@/core/capabilities/tool-selector";
import {
  type RuntimeHarnessConfig,
  finalizeConfigTransition,
} from "@/core/harness/configuration";
import {
  ADAPTATION_TRIGGERS,
  type AdaptationTrigger,
  evaluatePreDecisionTriggers,
} from "@/core/harness/adaptation-triggers";
import type {
  AgentDefinition,
  BudgetLimits,
  RunTaskState,
  UsageCounters,
} from "@/core/harness/types";
import { computeActionFingerprint } from "@/core/intelligence/action-fingerprint";
import { LoopDetector } from "@/core/intelligence/loop-detector";
import { evaluateExecutionProgress } from "@/core/intelligence/progress-monitor";
import { selectActiveSkills } from "@/core/skills/selector";
import type { PendingRunEvent } from "@/core/telemetry/events";
import {
  buildAdaptationOutcomeEvent,
  buildHarnessReconfiguredEvent,
  buildLoopDetectedEvent,
  buildProgressStalledEvent,
  buildRepeatedActionBlockedEvent,
  buildReplanRequestedEvent,
  buildSkillActivationEvent,
  buildToolsetChangedEvent,
} from "@/core/telemetry/harness-events";
import type { EvidenceRecord } from "@/types/evidence";
import type { RunStepRecord } from "@/types/run";
import type { ToolRegistry } from "@/tools/registry";

export interface PreDecisionAdaptationResult {
  config: RuntimeHarnessConfig;
  taskState: RunTaskState;
  events: PendingRunEvent[];
  triggersDetected: AdaptationTrigger[];
}

export interface PostStepAdaptationResult {
  nextTaskState: RunTaskState;
  events: PendingRunEvent[];
  shouldStopAsUnrecoverable: boolean;
  unrecoverableReason?: string;
}

export class AdaptationController {
  private readonly capabilityEngine = new CapabilityEngine();
  private readonly loopDetector = new LoopDetector();

  adaptBeforeDecision(params: {
    definition: AgentDefinition;
    userRequest: string;
    currentConfig: RuntimeHarnessConfig;
    taskState: RunTaskState;
    evidenceRecords: readonly EvidenceRecord[];
    registry: ToolRegistry;
    limits: BudgetLimits;
    usage: UsageCounters;
  }): PreDecisionAdaptationResult {
    const {
      definition,
      userRequest,
      currentConfig,
      taskState,
      evidenceRecords,
      registry,
      limits,
      usage,
    } = params;

    const triggers = evaluatePreDecisionTriggers({
      definition,
      config: currentConfig,
      taskState,
      evidenceRecords,
      limits,
      usage,
    });

    const events: PendingRunEvent[] = [];

    // Recompute stage-aligned active tools and skills deterministically
    let nextStage = determineExecutionStageForState({ definition, taskState });
    const resourceApproaching = triggers.some(
      (t) => t.trigger === ADAPTATION_TRIGGERS.RESOURCE_LIMIT_APPROACHING
    );
    const hasDeliverableTool =
      definition.enabledTools.includes("generate_spreadsheet") ||
      definition.enabledTools.includes("generate_report");

    if (
      resourceApproaching &&
      hasDeliverableTool &&
      taskState.generatedArtifactIds.length === 0
    ) {
      nextStage = "synthesize";
    }

    let nextTools: AutonomousToolId[] = this.capabilityEngine.selectActiveTools({
      definition,
      registry,
      executionStage: nextStage,
      taskState,
    });

    // If MISSING_CONTEXT was triggered and read_knowledge is authorized, ensure it is active
    if (
      triggers.some((t) => t.trigger === ADAPTATION_TRIGGERS.MISSING_CONTEXT) &&
      !nextTools.includes("read_knowledge")
    ) {
      const expansion = this.capabilityEngine.evaluateToolExpansion({
        requestedToolId: "read_knowledge",
        currentActiveTools: nextTools,
        definition,
        registry,
      });
      if (expansion.allowed) {
        nextTools = expansion.expandedTools;
      }
    }

    const nextSkills = selectActiveSkills({
      definition,
      userRequest,
      executionStage: nextStage,
      activeTools: nextTools,
    });

    const nextContextPolicy = resourceApproaching
      ? {
          ...currentConfig.contextPolicy,
          retainRecentObservations: Math.min(
            currentConfig.contextPolicy.retainRecentObservations,
            3
          ),
          targetTokens: Math.min(currentConfig.contextPolicy.targetTokens, 6000),
          compactionEnabled: true,
        }
      : currentConfig.contextPolicy;

    const { nextConfig, diff } = finalizeConfigTransition({
      previous: currentConfig,
      candidateWithoutVersionBump: {
        executionMode: "automatic",
        strategy: currentConfig.strategy,
        executionStage: nextStage,
        activeTools: nextTools,
        activeSkills: nextSkills,
        contextPolicy: nextContextPolicy,
        verificationRequirements: currentConfig.verificationRequirements,
        adaptationPolicy: currentConfig.adaptationPolicy,
        protectedInvariants: currentConfig.protectedInvariants,
      },
      definition,
      userRequest,
    });

    let nextTaskState = { ...taskState };

    if (diff.changed) {
      const primaryTrigger =
        triggers[0]?.trigger ?? ADAPTATION_TRIGGERS.NEW_RELEVANT_EVIDENCE;
      const reason =
        triggers.map((t) => t.reason).join(" ") ||
        `Adapted harness configuration for stage "${nextStage}".`;

      events.push(
        buildHarnessReconfiguredEvent({
          previousVersion: currentConfig.version,
          newVersion: nextConfig.version,
          trigger: primaryTrigger,
          changes: diff.diffs,
          reason,
          evidenceRefCount: evidenceRecords.length,
        })
      );

      if (diff.diffs.activeTools) {
        events.push(
          buildToolsetChangedEvent({
            previousTools: currentConfig.activeTools,
            newTools: nextConfig.activeTools,
            trigger: primaryTrigger,
            reason: `Active tools updated for stage "${nextStage}": [${nextConfig.activeTools.join(", ")}].`,
          })
        );
      }

      if (diff.diffs.activeSkills) {
        const prevSkillSet = new Set(currentConfig.activeSkills);
        const nextSkillSet = new Set(nextConfig.activeSkills);
        for (const s of nextConfig.activeSkills) {
          if (!prevSkillSet.has(s)) {
            events.push(
              buildSkillActivationEvent({
                action: "activated",
                skillId: s,
                trigger: primaryTrigger,
              })
            );
          }
        }
        for (const s of currentConfig.activeSkills) {
          if (!nextSkillSet.has(s)) {
            events.push(
              buildSkillActivationEvent({
                action: "deactivated",
                skillId: s,
                trigger: primaryTrigger,
              })
            );
          }
        }
      }

      events.push(
        buildAdaptationOutcomeEvent({
          applied: true,
          trigger: primaryTrigger,
          reason: `Harness transitioned v${currentConfig.version} -> v${nextConfig.version}.`,
        })
      );

      nextTaskState = {
        ...nextTaskState,
        runtimeHarnessConfig: nextConfig,
        adaptationHistory: [
          ...(nextTaskState.adaptationHistory ?? []).slice(-19),
          {
            previousVersion: currentConfig.version,
            newVersion: nextConfig.version,
            trigger: primaryTrigger,
            reason,
            timestamp: new Date().toISOString(),
          },
        ],
      };
    }

    return {
      config: nextConfig,
      taskState: nextTaskState,
      events,
      triggersDetected: triggers.map((t) => t.trigger),
    };
  }

  evaluateAfterToolStep(params: {
    actionName: string;
    argumentsObj: Record<string, unknown>;
    succeeded: boolean;
    errorCode?: string | null;
    artifactCreated: boolean;
    newEvidenceRows: Array<Pick<EvidenceRecord, "source_url" | "excerpt">>;
    stateDigestAfterStep: string;
    taskStateAfterStep: RunTaskState;
    committedSteps: readonly RunStepRecord[];
    config: RuntimeHarnessConfig;
  }): PostStepAdaptationResult {
    const {
      actionName,
      argumentsObj,
      succeeded,
      errorCode,
      artifactCreated,
      newEvidenceRows,
      stateDigestAfterStep,
      taskStateAfterStep,
      committedSteps,
      config,
    } = params;

    const events: PendingRunEvent[] = [];
    const nextTaskState: RunTaskState = { ...taskStateAfterStep };

    const progress = evaluateExecutionProgress({
      actionName,
      succeeded,
      artifactCreated,
      newEvidenceRows,
      taskState: nextTaskState,
    });

    nextTaskState.knownEvidenceHashes = progress.updatedKnownEvidenceHashes;
    nextTaskState.consecutiveNoProgressSteps = progress.consecutiveNoProgressSteps;

    const fingerprint = computeActionFingerprint(actionName, argumentsObj);
    const matchingPriorFailures = committedSteps.filter(
      (s) => s.action_fingerprint === fingerprint && s.status === "failed"
    ).length;
    const totalFailuresForFingerprint =
      matchingPriorFailures + (succeeded ? 0 : 1);

    const maxFailures = config.adaptationPolicy.maxSameActionFailures;
    const shouldBlockFailedLoop =
      config.adaptationPolicy.loopDetectionEnabled &&
      !succeeded &&
      totalFailuresForFingerprint >= maxFailures;

    const shouldFlagNoProgressLoop =
      config.adaptationPolicy.loopDetectionEnabled &&
      progress.consecutiveNoProgressSteps >= 3 &&
      nextTaskState.generatedArtifactIds.length === 0;

    if (shouldBlockFailedLoop) {
      const reason = `Blocked repeated failed action "${actionName}" after ${totalFailuresForFingerprint} failed attempts (${errorCode ?? "FAILED"}).`;
      nextTaskState.blockedActions = this.loopDetector.recordBlockedAction({
        existing: nextTaskState.blockedActions,
        fingerprint,
        actionName,
        stateDigest: stateDigestAfterStep,
        failureCount: totalFailuresForFingerprint,
        reason,
      });

      events.push(
        buildLoopDetectedEvent({
          kind: "repeated_failed_action",
          actionName,
          fingerprint,
          occurrences: totalFailuresForFingerprint,
          reason,
        }),
        buildRepeatedActionBlockedEvent({
          actionName,
          fingerprint,
          reason,
        })
      );

      if (
        config.adaptationPolicy.replanningEnabled &&
        (nextTaskState.replanCount ?? 0) < config.adaptationPolicy.maxReplansPerRun
      ) {
        nextTaskState.pendingReplan = {
          trigger:
            errorCode === "INVALID_TOOL_INPUT"
              ? ADAPTATION_TRIGGERS.INVALID_TOOL_ARGUMENTS
              : errorCode === "TOOL_NOT_ALLOWED" || errorCode === "TOOL_NOT_FOUND"
                ? ADAPTATION_TRIGGERS.TOOL_UNAVAILABLE
                : ADAPTATION_TRIGGERS.REPEATED_FAILED_ACTION,
          reason,
          blockedActionName: actionName,
          blockedFingerprint: fingerprint,
          requestedAt: new Date().toISOString(),
        };
        events.push(
          buildReplanRequestedEvent({
            trigger: nextTaskState.pendingReplan.trigger,
            reason,
          })
        );
      } else {
        return {
          nextTaskState,
          events,
          shouldStopAsUnrecoverable: true,
          unrecoverableReason: `${reason} Replanning limit reached.`,
        };
      }
    } else if (shouldFlagNoProgressLoop) {
      const reason = `Execution made no measurable progress across ${progress.consecutiveNoProgressSteps} consecutive steps.`;
      events.push(
        buildProgressStalledEvent({
          consecutiveNoProgressSteps: progress.consecutiveNoProgressSteps,
          reason,
        })
      );
      if (
        config.adaptationPolicy.replanningEnabled &&
        !nextTaskState.pendingReplan &&
        (nextTaskState.replanCount ?? 0) < config.adaptationPolicy.maxReplansPerRun
      ) {
        nextTaskState.pendingReplan = {
          trigger: ADAPTATION_TRIGGERS.NO_MEANINGFUL_PROGRESS,
          reason,
          blockedActionName: actionName,
          blockedFingerprint: fingerprint,
          requestedAt: new Date().toISOString(),
        };
        events.push(
          buildReplanRequestedEvent({
            trigger: ADAPTATION_TRIGGERS.NO_MEANINGFUL_PROGRESS,
            reason,
          })
        );
      }
    }

    return {
      nextTaskState,
      events,
      shouldStopAsUnrecoverable: false,
    };
  }
}
