import { z } from "zod";

export const ARTIFACT_STATUSES = [
  "pending",
  "ready",
  "failed",
  "deleted",
] as const;

export const artifactStatusSchema = z.enum(ARTIFACT_STATUSES);
export type ArtifactStatus = z.infer<typeof artifactStatusSchema>;

export interface ArtifactRecord {
  id: string;
  owner_id: string;
  run_id: string;
  file_name: string;
  file_format: string;
  mime_type: string;
  storage_reference: string;
  file_size: number;
  status: ArtifactStatus;
  created_at: string;
}

export const createArtifactInputSchema = z.object({
  run_id: z.string().uuid(),
  file_name: z.string().trim().min(1),
  file_format: z.string().trim().min(1),
  mime_type: z.string().trim().min(1),
  storage_reference: z.string().trim().min(1),
  file_size: z.number().int().min(0).default(0),
  status: artifactStatusSchema.default("pending"),
});

export type CreateArtifactInput = z.input<typeof createArtifactInputSchema>;
