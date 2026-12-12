import { z } from "zod";

export const PROTECTED_ACTIONS = ["delete_artifact"] as const;
export type ProtectedActionName = (typeof PROTECTED_ACTIONS)[number];

export const deleteArtifactActionPayloadSchema = z
  .object({
    artifactId: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).default("Artifact cleanup"),
  })
  .strict();

export type DeleteArtifactActionPayload = z.infer<
  typeof deleteArtifactActionPayloadSchema
>;

export const requestApprovalInputSchema = z.object({
  ownerId: z.string().uuid(),
  runId: z.string().uuid(),
  protectedAction: z.enum(PROTECTED_ACTIONS),
  targetResource: z.string().trim().min(1).max(200),
  actionPayload: z.record(z.string(), z.unknown()),
  ttlSeconds: z.number().int().min(60).max(86_400).default(900),
});

export type RequestApprovalInput = z.input<typeof requestApprovalInputSchema>;

export const approvalDecisionInputSchema = z.object({
  approvalId: z.string().uuid(),
  ownerId: z.string().uuid(),
  decision: z.enum(["approved", "rejected"]),
  expectedActionHash: z.string().trim().min(32).max(128),
  reason: z.string().trim().max(500).optional(),
});

export type ApprovalDecisionInput = z.input<typeof approvalDecisionInputSchema>;
