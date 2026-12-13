import { z } from "zod";
import type { ApprovalExecutionStatus, ApprovalStatus } from "@/types/approval";
import type { ArtifactStatus } from "@/types/artifact";

export const MAX_APPROVAL_REASON_CHARS = 500;

export const PRIVILEGED_APPROVAL_DECISION_KEYS = [
  "ownerId",
  "owner_id",
  "toolId",
  "protectedAction",
  "protected_action",
  "targetResource",
  "target_resource",
  "storageReference",
  "storage_reference",
  "actionPayload",
  "action_payload",
  "actionHash",
  "action_hash",
  "status",
  "executionStatus",
  "execution_status",
  "permissions",
  "resourceConfig",
  "resource_config",
] as const;

export const approvalDecisionSubmissionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    reason: z
      .string()
      .trim()
      .max(
        MAX_APPROVAL_REASON_CHARS,
        `Decision note must be at most ${MAX_APPROVAL_REASON_CHARS} characters.`
      )
      .optional(),
  })
  .strict();

export type ApprovalDecisionSubmission = z.infer<
  typeof approvalDecisionSubmissionSchema
>;

export function findUnexpectedPrivilegedApprovalFields(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return [];
  }
  const record = raw as Record<string, unknown>;
  return PRIVILEGED_APPROVAL_DECISION_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(record, key)
  );
}

export interface WorkspaceApprovalArtifactTarget {
  id: string;
  fileName: string;
  fileFormat: string;
  fileSize: number;
  status: ArtifactStatus;
}

export interface WorkspaceApprovalRecordDto {
  id: string;
  runId: string;
  protectedAction: string;
  actionDescription: string;
  riskCategory: "destructive";
  targetResource: string;
  targetArtifact: WorkspaceApprovalArtifactTarget | null;
  requestReason: string;
  consequenceSummary: string;
  status: ApprovalStatus;
  executionStatus: ApprovalExecutionStatus;
  outcomeSummary: string;
  requiresManualReview: boolean;
  decisionReason: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
}

export interface ApprovalDecisionResponseDto {
  approval: WorkspaceApprovalRecordDto;
  executionOutcome: "rejected" | "succeeded" | "failed" | "outcome_unknown";
  requiresManualReview: boolean;
  shouldContinueRun: boolean;
  message: string;
}
