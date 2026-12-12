import type { AgentDefinition } from "@/core/harness/types";
import { classifyToolRisk } from "@/core/safety/risk-classifier";

export interface PermissionCheckResult {
  allowed: boolean;
  code?: string;
  reason?: string;
}

export function assertTrustedOwnerIdentity(
  trustedOwnerId: string,
  resourceOwnerId: string
): PermissionCheckResult {
  if (!trustedOwnerId || trustedOwnerId !== resourceOwnerId) {
    return {
      allowed: false,
      code: "OWNER_MISMATCH",
      reason: "Cross-workspace resource ownership check failed.",
    };
  }
  return { allowed: true };
}

export function checkToolAuthorization(params: {
  toolId: string;
  definition: AgentDefinition;
  activeTools?: readonly string[];
}): PermissionCheckResult {
  const { toolId, definition, activeTools } = params;

  if (!definition.enabledTools.includes(toolId)) {
    return {
      allowed: false,
      code: "TOOL_NOT_ALLOWED",
      reason: `Tool "${toolId}" is disabled by the immutable agent snapshot.`,
    };
  }

  const riskLevel = classifyToolRisk(toolId);
  if (riskLevel === "destructive") {
    return {
      allowed: false,
      code: "APPROVAL_REQUIRED",
      reason: `Destructive tool "${toolId}" is barred from autonomous execution and requires explicit human approval.`,
    };
  }

  if (activeTools && !activeTools.includes(toolId)) {
    return {
      allowed: false,
      code: "CAPABILITY_RESTRICTED",
      reason: `Tool "${toolId}" is outside currently exposed harness capabilities.`,
    };
  }

  return { allowed: true };
}

export function checkApprovalPrerequisitePermission(params: {
  toolId: string;
  definition: AgentDefinition;
}): PermissionCheckResult {
  if (!params.definition.enabledTools.includes(params.toolId)) {
    return {
      allowed: false,
      code: "TOOL_NOT_ALLOWED",
      reason: `Protected tool "${params.toolId}" is not enabled on this agent definition; approval cannot grant disabled permissions.`,
    };
  }
  return { allowed: true };
}
