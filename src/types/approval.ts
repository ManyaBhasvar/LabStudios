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
  created_at: string;
}

export const createApprovalInputSchema = z.object({
  run_id: z.string().uuid(),
  protected_action: z.string().trim().min(1),
  target_resource: z.string().trim().min(1),
  action_payload: z.record(z.string(), z.unknown()).default({}),
  action_hash: z.string().trim().min(1),
  expires_at: z.string().datetime(),
  idempotency_key: z.string().trim().min(1),
});

export type CreateApprovalInput = z.input<typeof createApprovalInputSchema>;
