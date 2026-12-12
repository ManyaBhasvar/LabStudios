import type { RuntimeHarnessConfig } from "@/core/harness/configuration";
import type { AgentDefinition } from "@/core/harness/types";
import { validateProposedToolAction, type SafetyValidationResult } from "@/core/safety/action-validator";
import {
  assertTrustedOwnerIdentity,
  checkApprovalPrerequisitePermission,
} from "@/core/safety/permissions";
import {
  checkArgumentsSafetyPolicy,
  scanExternalTextForInjectionSignals,
  verifyHarnessConfigSafetyInvariants,
  type PolicyEvaluationResult,
} from "@/core/safety/policies";
import { classifyToolRisk } from "@/core/safety/risk-classifier";
import type { PendingRunEvent } from "@/core/telemetry/events";
import {
  buildPolicyViolationBlockedEvent,
  buildUnsafeActionBlockedEvent,
} from "@/core/telemetry/safety-events";

export class SafetyKernel {
  classifyRisk(toolId: string) {
    return classifyToolRisk(toolId);
  }

  validateToolProposal(params: {
    toolId: string;
    argumentsObj: Record<string, unknown>;
    trustedOwnerId: string;
    definition: AgentDefinition;
    activeTools?: readonly string[];
    registeredTools: ReadonlySet<string>;
    knownArtifactIds?: readonly string[];
  }): { verdict: SafetyValidationResult; events: PendingRunEvent[] } {
    const verdict = validateProposedToolAction(params);
    const events: PendingRunEvent[] = [];

    if (!verdict.allowed) {
      if (verdict.requiresApproval) {
        events.push(
          buildUnsafeActionBlockedEvent({
            toolName: params.toolId,
            riskLevel: verdict.riskLevel,
            reason: verdict.reason ?? "Human approval required.",
          })
        );
      } else {
        events.push(
          buildPolicyViolationBlockedEvent({
            policyCode: verdict.code ?? "SAFETY_POLICY_VIOLATION",
            toolName: params.toolId,
            reason: verdict.reason ?? "Tool invocation blocked by SafetyKernel.",
          })
        );
      }
    }

    return { verdict, events };
  }

  validateProtectedActionApprovalEligibility(params: {
    trustedOwnerId: string;
    resourceOwnerId: string;
    toolId: string;
    argumentsObj: Record<string, unknown>;
    definition: AgentDefinition;
  }): PolicyEvaluationResult {
    const ownerCheck = assertTrustedOwnerIdentity(
      params.trustedOwnerId,
      params.resourceOwnerId
    );
    if (!ownerCheck.allowed) {
      return ownerCheck;
    }

    const permCheck = checkApprovalPrerequisitePermission({
      toolId: params.toolId,
      definition: params.definition,
    });
    if (!permCheck.allowed) {
      return permCheck;
    }

    return checkArgumentsSafetyPolicy({
      toolId: params.toolId,
      argumentsObj: params.argumentsObj,
      trustedOwnerId: params.trustedOwnerId,
    });
  }

  validateHarnessConfigInvariants(params: {
    candidate: RuntimeHarnessConfig;
    definition: AgentDefinition;
    userRequest: string;
  }): PolicyEvaluationResult {
    return verifyHarnessConfigSafetyInvariants(params);
  }

  inspectExternalUntrustedContent(text: string): {
    injectionSignalsDetected: boolean;
    matchedSignals: string[];
  } {
    const scan = scanExternalTextForInjectionSignals(text);
    return {
      injectionSignalsDetected: scan.detected,
      matchedSignals: scan.matchedSignals,
    };
  }
}
