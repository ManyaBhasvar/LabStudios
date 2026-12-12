import type { AgentDefinition } from "@/core/harness/types";
import {
  checkApprovalPrerequisitePermission,
  checkToolAuthorization,
} from "@/core/safety/permissions";
import { checkArgumentsSafetyPolicy } from "@/core/safety/policies";
import { classifyToolRisk } from "@/core/safety/risk-classifier";
import type { ToolRiskLevel } from "@/tools/types";

export interface SafetyValidationResult {
  allowed: boolean;
  requiresApproval: boolean;
  riskLevel: ToolRiskLevel;
  code?: string;
  reason?: string;
}

export function validateProposedToolAction(params: {
  toolId: string;
  argumentsObj: Record<string, unknown>;
  trustedOwnerId: string;
  definition: AgentDefinition;
  activeTools?: readonly string[];
  registeredTools: ReadonlySet<string>;
  knownArtifactIds?: readonly string[];
}): SafetyValidationResult {
  const {
    toolId,
    argumentsObj,
    trustedOwnerId,
    definition,
    activeTools,
    registeredTools,
    knownArtifactIds,
  } = params;

  const riskLevel = classifyToolRisk(toolId);

  if (!registeredTools.has(toolId)) {
    return {
      allowed: false,
      requiresApproval: false,
      riskLevel,
      code: "TOOL_NOT_FOUND",
      reason: `Proposed tool "${toolId}" is not registered in ToolRegistry.`,
    };
  }

  const argPolicy = checkArgumentsSafetyPolicy({
    toolId,
    argumentsObj,
    trustedOwnerId,
    knownArtifactIds,
  });
  if (!argPolicy.allowed) {
    return {
      allowed: false,
      requiresApproval: false,
      riskLevel,
      code: argPolicy.code,
      reason: argPolicy.reason,
    };
  }

  if (riskLevel === "destructive") {
    const prereq = checkApprovalPrerequisitePermission({ toolId, definition });
    if (!prereq.allowed) {
      return {
        allowed: false,
        requiresApproval: false,
        riskLevel,
        code: prereq.code,
        reason: prereq.reason,
      };
    }

    return {
      allowed: false,
      requiresApproval: true,
      riskLevel,
      code: "APPROVAL_REQUIRED",
      reason: `Protected destructive tool "${toolId}" requires explicit human approval.`,
    };
  }

  const permCheck = checkToolAuthorization({
    toolId,
    definition,
    activeTools,
  });

  if (!permCheck.allowed) {
    return {
      allowed: false,
      requiresApproval: false,
      riskLevel,
      code: permCheck.code,
      reason: permCheck.reason,
    };
  }

  return {
    allowed: true,
    requiresApproval: false,
    riskLevel,
  };
}
