import { z } from "zod";

export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "consumed",
] as const;

export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const APPROVAL_EXECUTION_STATUSES = [
  "not_started",
  "started",
  "succeeded",
  "failed",
  "outcome_unknown",
] as const;

export const approvalExecutionStatusSchema = z.enum(APPROVAL_EXECUTION_STATUSES);
export type ApprovalExecutionStatus = z.infer<typeof approvalExecutionStatusSchema>;

export interface ApprovalRecord {
  id: string;
  owner_id: string;
  run_id: string;
  protected_action: string;
  target_resource: string;
  action_payload: Record<string, unknown>;
  action_hash: string;
  status: ApprovalStatus;
  expires_at: string;
  decided_at: string | null;
  consumed_at: string | null;
  idempotency_key: string;
  operation_id: string | null;
  decision_reason: string | null;
  execution_status: ApprovalExecutionStatus;
  execution_error: Record<string, unknown> | null;
  created_at: string;
}
