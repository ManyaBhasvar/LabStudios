import crypto from "node:crypto";
import type { ApprovalRecord } from "@/types/approval";
import { deleteArtifactActionPayloadSchema } from "@/core/approvals/schemas";

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => sortJsonKeys(v));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) {
        out[key] = sortJsonKeys(val);
      }
    }
    return out;
  }
  return value;
}

export function canonicalizeProtectedPayload(
  protectedAction: string,
  rawPayload: Record<string, unknown>
): Record<string, unknown> {
  if (protectedAction === "delete_artifact") {
    const parsed = deleteArtifactActionPayloadSchema.parse(rawPayload);
    return sortJsonKeys(parsed) as Record<string, unknown>;
  }
  return sortJsonKeys(rawPayload) as Record<string, unknown>;
}

export function computeApprovalActionHash(params: {
  ownerId: string;
  runId: string;
  protectedAction: string;
  targetResource: string;
  canonicalPayload: Record<string, unknown>;
}): string {
  const envelope = {
    ownerId: params.ownerId,
    runId: params.runId,
    protectedAction: params.protectedAction,
    targetResource: params.targetResource,
    payload: sortJsonKeys(params.canonicalPayload),
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(envelope))
    .digest("hex");
}

export function verifyExactApprovalBinding(
  approval: ApprovalRecord,
  expected: {
    ownerId: string;
    runId?: string;
    protectedAction?: string;
    targetResource: string;
    canonicalPayload?: Record<string, unknown>;
  }
): { valid: boolean; reason?: string } {
  if (approval.owner_id !== expected.ownerId) {
    return { valid: false, reason: "Approval owner mismatch." };
  }
  if (expected.runId && approval.run_id !== expected.runId) {
    return { valid: false, reason: "Approval run mismatch." };
  }
  if (
    expected.protectedAction &&
    approval.protected_action !== expected.protectedAction
  ) {
    return { valid: false, reason: "Protected action name mismatch." };
  }
  if (approval.target_resource !== expected.targetResource) {
    return {
      valid: false,
      reason: `Target resource mismatch (expected ${expected.targetResource}, approval bound to ${approval.target_resource}).`,
    };
  }
  const recomputedHash = computeApprovalActionHash({
    ownerId: approval.owner_id,
    runId: approval.run_id,
    protectedAction: approval.protected_action,
    targetResource: approval.target_resource,
    canonicalPayload: expected.canonicalPayload ?? approval.action_payload,
  });
  if (recomputedHash !== approval.action_hash) {
    return {
      valid: false,
      reason: "Canonical action payload hash does not match bound approval hash.",
    };
  }
  return { valid: true };
}
