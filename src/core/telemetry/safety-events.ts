import { buildRunEvent, type PendingRunEvent } from "@/core/telemetry/events";

export function buildPolicyViolationBlockedEvent(params: {
  policyCode: string;
  toolName?: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent(
    "policy_violation_blocked",
    `Safety policy "${params.policyCode}" blocked action${params.toolName ? ` (${params.toolName})` : ""}: ${params.reason}`,
    params
  );
}

export function buildUnsafeActionBlockedEvent(params: {
  toolName: string;
  riskLevel: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent(
    "unsafe_action_blocked",
    `Unsafe ${params.riskLevel} tool action "${params.toolName}" blocked: ${params.reason}`,
    params
  );
}

export function buildApprovalRequestedEvent(params: {
  approvalId: string;
  protectedAction: string;
  targetResource: string;
  actionHash: string;
  expiresAt: string;
}): PendingRunEvent {
  return buildRunEvent(
    "approval_requested",
    `Approval requested (${params.approvalId}) for "${params.protectedAction}" on ${params.targetResource}.`,
    params
  );
}

export function buildApprovalGrantedEvent(params: {
  approvalId: string;
  protectedAction: string;
  targetResource: string;
  actionHash: string;
}): PendingRunEvent {
  return buildRunEvent(
    "approval_granted",
    `Explicit approval granted (${params.approvalId}) for "${params.protectedAction}" on ${params.targetResource}.`,
    params
  );
}

export function buildApprovalRejectedEvent(params: {
  approvalId: string;
  protectedAction: string;
  targetResource: string;
  reason?: string;
}): PendingRunEvent {
  return buildRunEvent(
    "approval_rejected",
    `Approval rejected (${params.approvalId}) for "${params.protectedAction}" on ${params.targetResource}.`,
    params
  );
}

export function buildApprovalExpiredEvent(params: {
  approvalId: string;
  protectedAction: string;
  targetResource: string;
}): PendingRunEvent {
  return buildRunEvent(
    "approval_expired",
    `Approval expired (${params.approvalId}) before execution of "${params.protectedAction}".`,
    params
  );
}

export function buildProtectedActionEvent(params: {
  phase: "started" | "completed" | "failed";
  approvalId: string;
  operationId: string;
  protectedAction: string;
  targetResource: string;
  details: string;
}): PendingRunEvent {
  const eventType =
    params.phase === "started"
      ? "protected_action_started"
      : params.phase === "completed"
        ? "protected_action_completed"
        : "protected_action_failed";
  return buildRunEvent(eventType, params.details, params);
}
