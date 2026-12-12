import { z } from "zod";

export const VERIFICATION_METHODS = [
  "url_fetch",
  "search_extract",
  "schema_check",
  "cross_reference",
  "manual_review",
  "other",
] as const;

export const verificationMethodSchema = z.enum(VERIFICATION_METHODS);
export type VerificationMethod = z.infer<typeof verificationMethodSchema>;

export const VERIFICATION_STATUSES = [
  "unverified",
  "verified",
  "partially_verified",
  "contradicted",
  "unknown",
  "requires_review",
  "stale",
  "failed",
] as const;

export const verificationStatusSchema = z.enum(VERIFICATION_STATUSES);
export type VerificationStatus = z.infer<typeof verificationStatusSchema>;

export interface EvidenceRecord {
  id: string;
  run_id: string;
  step_id: string | null;
  source_url: string | null;
  excerpt: string;
  source_reference: Record<string, unknown>;
  verification_method: VerificationMethod;
  verification_status: VerificationStatus;
  retrieved_at: string;
  metadata: Record<string, unknown>;
}

export const createEvidenceInputSchema = z.object({
  run_id: z.string().uuid(),
  step_id: z.string().uuid().nullable().default(null),
  source_url: z.string().url().nullable().default(null),
  excerpt: z.string().default(""),
  source_reference: z.record(z.string(), z.unknown()).default({}),
  verification_method: verificationMethodSchema,
  verification_status: verificationStatusSchema.default("unverified"),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export type CreateEvidenceInput = z.input<typeof createEvidenceInputSchema>;
