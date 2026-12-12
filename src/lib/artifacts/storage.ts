import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildPrivateArtifactStoragePath } from "@/lib/artifacts/security";
import { sanitizeDatabaseError } from "@/lib/database/errors";
import {
  assertRecordOwnership,
  assertValidOwnerId,
} from "@/lib/database/ownership";
import { getRunForOwner } from "@/lib/database/runs";
import { ToolError } from "@/tools/errors";
import type { ArtifactRecord } from "@/types/artifact";

export const PRIVATE_ARTIFACTS_BUCKET = "artifacts";

export interface StoreArtifactParams {
  ownerId: string;
  runId: string;
  invocationId: string;
  filename: string;
  fileFormat: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface ArtifactStorageAdapter {
  saveArtifact(params: StoreArtifactParams): Promise<ArtifactRecord>;
  getArtifactMetadata(
    ownerId: string,
    artifactId: string
  ): Promise<ArtifactRecord | null>;
  downloadArtifact(
    ownerId: string,
    artifactId: string
  ): Promise<{ artifact: ArtifactRecord; bytes: Uint8Array }>;
}

export class PrivateArtifactStorageService implements ArtifactStorageAdapter {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async saveArtifact(params: StoreArtifactParams): Promise<ArtifactRecord> {
    const validOwnerId = assertValidOwnerId(params.ownerId);
    const run = await getRunForOwner(this.client, validOwnerId, params.runId);
    if (!run) {
      throw new ToolError({
        code: "PERMISSION_DENIED",
        message: "Target run does not exist or belongs to another workspace.",
        retryable: false,
        toolId: "artifact_storage",
        invocationId: params.invocationId,
        httpStatus: 403,
      });
    }

    const storagePath = buildPrivateArtifactStoragePath(
      validOwnerId,
      params.runId,
      params.invocationId,
      params.filename
    );

    // Idempotent duplicate check using deterministic invocation-scoped storage path.
    const { data: existing, error: existingErr } = await this.client
      .from("artifacts")
      .select("*")
      .eq("owner_id", validOwnerId)
      .eq("run_id", params.runId)
      .eq("storage_reference", storagePath)
      .maybeSingle();

    if (existingErr) {
      throw new ToolError({
        code: "ARTIFACT_STORAGE_ERROR",
        message: "Unable to verify existing artifact metadata.",
        retryable: false,
        toolId: "artifact_storage",
        invocationId: params.invocationId,
      });
    }

    if (existing) {
      return assertRecordOwnership(existing as ArtifactRecord, validOwnerId);
    }

    const { error: uploadError } = await this.client.storage
      .from(PRIVATE_ARTIFACTS_BUCKET)
      .upload(storagePath, params.bytes, {
        contentType: params.mimeType,
        upsert: false,
      });

    if (uploadError) {
      throw new ToolError({
        code: "ARTIFACT_STORAGE_ERROR",
        message: "Failed to upload generated artifact to private storage.",
        retryable: false,
        toolId: "artifact_storage",
        invocationId: params.invocationId,
      });
    }

    const { data: inserted, error: insertError } = await this.client
      .from("artifacts")
      .insert({
        owner_id: validOwnerId,
        run_id: params.runId,
        file_name: params.filename,
        file_format: params.fileFormat,
        mime_type: params.mimeType,
        storage_reference: storagePath,
        file_size: params.bytes.byteLength,
        status: "ready",
      })
      .select("*")
      .single();

    if (insertError) {
      // Compensating cleanup so partial storage upload does not leave an orphan object.
      await this.client.storage
        .from(PRIVATE_ARTIFACTS_BUCKET)
        .remove([storagePath]);

      const safeErr = sanitizeDatabaseError(insertError);
      throw new ToolError({
        code: "ARTIFACT_STORAGE_ERROR",
        message: `Failed to record artifact metadata: ${safeErr.message}`,
        retryable: false,
        toolId: "artifact_storage",
        invocationId: params.invocationId,
      });
    }

    return assertRecordOwnership(inserted as ArtifactRecord, validOwnerId);
  }

  async getArtifactMetadata(
    ownerId: string,
    artifactId: string
  ): Promise<ArtifactRecord | null> {
    const validOwnerId = assertValidOwnerId(ownerId);
    const { data, error } = await this.client
      .from("artifacts")
      .select("*")
      .eq("id", artifactId)
      .eq("owner_id", validOwnerId)
      .maybeSingle();

    if (error) {
      throw sanitizeDatabaseError(error);
    }

    return data as ArtifactRecord | null;
  }

  async listArtifactsForRun(
    ownerId: string,
    runId: string
  ): Promise<ArtifactRecord[]> {
    const validOwnerId = assertValidOwnerId(ownerId);
    const { data, error } = await this.client
      .from("artifacts")
      .select("*")
      .eq("owner_id", validOwnerId)
      .eq("run_id", runId)
      .order("created_at", { ascending: true });

    if (error) {
      throw sanitizeDatabaseError(error);
    }

    return (data ?? []) as ArtifactRecord[];
  }

  async downloadArtifact(
    ownerId: string,
    artifactId: string
  ): Promise<{ artifact: ArtifactRecord; bytes: Uint8Array }> {
    const validOwnerId = assertValidOwnerId(ownerId);
    const { data: record, error: lookupError } = await this.client
      .from("artifacts")
      .select("*")
      .eq("id", artifactId)
      .maybeSingle();

    if (lookupError) {
      throw sanitizeDatabaseError(lookupError);
    }

    const artifact = assertRecordOwnership(
      record as ArtifactRecord | null,
      validOwnerId
    );

    if (artifact.status !== "ready") {
      throw new ToolError({
        code: "ARTIFACT_STORAGE_ERROR",
        message: "Artifact is not ready for retrieval.",
        retryable: false,
        toolId: "artifact_storage",
        invocationId: artifactId,
      });
    }

    const { data: blob, error: downloadError } = await this.client.storage
      .from(PRIVATE_ARTIFACTS_BUCKET)
      .download(artifact.storage_reference);

    if (downloadError || !blob) {
      throw new ToolError({
        code: "ARTIFACT_STORAGE_ERROR",
        message: "Unable to download artifact bytes from private storage.",
        retryable: false,
        toolId: "artifact_storage",
        invocationId: artifactId,
      });
    }

    const arrayBuffer = await blob.arrayBuffer();
    return {
      artifact,
      bytes: new Uint8Array(arrayBuffer),
    };
  }
}
