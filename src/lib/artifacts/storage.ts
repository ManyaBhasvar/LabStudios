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

  async findArtifactByInvocation(params: {
    ownerId: string;
    runId: string;
    invocationId: string;
    filename: string;
  }): Promise<ArtifactRecord | null> {
    const validOwnerId = assertValidOwnerId(params.ownerId);
    const storagePath = buildPrivateArtifactStoragePath(
      validOwnerId,
      params.runId,
      params.invocationId,
      params.filename
    );

    const { data, error } = await this.client
      .from("artifacts")
      .select("*")
      .eq("owner_id", validOwnerId)
      .eq("run_id", params.runId)
      .eq("storage_reference", storagePath)
      .maybeSingle();

    if (error) {
      throw sanitizeDatabaseError(error);
    }

    return data ? assertRecordOwnership(data as ArtifactRecord, validOwnerId) : null;
  }

  async reconcileInterruptedArtifact(params: {
    ownerId: string;
    runId: string;
    invocationId: string;
    filename: string;
    fileFormat: string;
    mimeType: string;
  }): Promise<{
    outcome: "existing_metadata" | "recovered_storage_upload" | "not_found" | "corrupt";
    artifact: ArtifactRecord | null;
  }> {
    const validOwnerId = assertValidOwnerId(params.ownerId);
    const run = await getRunForOwner(this.client, validOwnerId, params.runId);
    if (!run) {
      return { outcome: "not_found", artifact: null };
    }

    const storagePath = buildPrivateArtifactStoragePath(
      validOwnerId,
      params.runId,
      params.invocationId,
      params.filename
    );

    // Scenario C: Check if DB metadata already exists
    const existing = await this.findArtifactByInvocation(params);
    if (existing) {
      if (existing.status !== "ready" || existing.file_size <= 0) {
        return { outcome: "corrupt", artifact: null };
      }
      const { data: blob, error: dlErr } = await this.client.storage
        .from(PRIVATE_ARTIFACTS_BUCKET)
        .download(existing.storage_reference);
      if (dlErr || !blob) {
        return { outcome: "corrupt", artifact: null };
      }
      return { outcome: "existing_metadata", artifact: existing };
    }

    // Scenario D: Metadata insert did not commit; check if storage object exists at deterministic path
    const { data: blob, error: storageErr } = await this.client.storage
      .from(PRIVATE_ARTIFACTS_BUCKET)
      .download(storagePath);

    if (storageErr || !blob) {
      return { outcome: "not_found", artifact: null };
    }

    const buf = await blob.arrayBuffer();
    if (buf.byteLength <= 0) {
      return { outcome: "corrupt", artifact: null };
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
        file_size: buf.byteLength,
        status: "ready",
      })
      .select("*")
      .single();

    if (insertError) {
      throw sanitizeDatabaseError(insertError);
    }

    return {
      outcome: "recovered_storage_upload",
      artifact: assertRecordOwnership(inserted as ArtifactRecord, validOwnerId),
    };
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

  /**
   * Checks whether an artifact's backing storage object exists without mutating state.
   */
  async verifyStorageObjectExists(
    ownerId: string,
    storageReference: string
  ): Promise<boolean> {
    assertValidOwnerId(ownerId);
    if (!storageReference.startsWith(`owners/${ownerId}/`)) {
      return false;
    }
    const { data, error } = await this.client.storage
      .from(PRIVATE_ARTIFACTS_BUCKET)
      .download(storageReference);
    return !error && Boolean(data);
  }

  /**
   * Executes approved deletion against private Storage and marks metadata `deleted`.
   * Database status updates and Storage deletion are separate operations; never claims
   * distributed transaction atomicity. Caller holds an atomic approval claim + journal row.
   */
  async deleteApprovedArtifact(params: {
    ownerId: string;
    runId: string;
    artifactId: string;
  }): Promise<{
    deletedFromStorage: boolean;
    deletedMetadata: boolean;
    artifact: ArtifactRecord;
    errorMessage?: string;
  }> {
    const validOwnerId = assertValidOwnerId(params.ownerId);
    const { data: record, error: lookupError } = await this.client
      .from("artifacts")
      .select("*")
      .eq("id", params.artifactId)
      .maybeSingle();

    if (lookupError) {
      throw sanitizeDatabaseError(lookupError);
    }

    const artifact = assertRecordOwnership(
      record as ArtifactRecord | null,
      validOwnerId
    );

    if (artifact.run_id !== params.runId) {
      throw new ToolError({
        code: "PERMISSION_DENIED",
        message: "Target artifact does not belong to the specified authorized run.",
        retryable: false,
        toolId: "delete_artifact",
        invocationId: params.artifactId,
        httpStatus: 403,
      });
    }

    if (!artifact.storage_reference.startsWith(`owners/${validOwnerId}/runs/${params.runId}/`)) {
      throw new ToolError({
        code: "PERMISSION_DENIED",
        message: "Artifact storage reference failed ownership path validation.",
        retryable: false,
        toolId: "delete_artifact",
        invocationId: params.artifactId,
        httpStatus: 403,
      });
    }

    if (artifact.status === "deleted") {
      return {
        deletedFromStorage: true,
        deletedMetadata: true,
        artifact,
      };
    }

    const { error: removeError } = await this.client.storage
      .from(PRIVATE_ARTIFACTS_BUCKET)
      .remove([artifact.storage_reference]);

    if (removeError) {
      return {
        deletedFromStorage: false,
        deletedMetadata: false,
        artifact,
        errorMessage: removeError.message,
      };
    }

    const { data: updated, error: updateError } = await this.client
      .from("artifacts")
      .update({ status: "deleted" })
      .eq("id", artifact.id)
      .eq("owner_id", validOwnerId)
      .select("*")
      .single();

    if (updateError) {
      return {
        deletedFromStorage: true,
        deletedMetadata: false,
        artifact,
        errorMessage: updateError.message,
      };
    }

    return {
      deletedFromStorage: true,
      deletedMetadata: true,
      artifact: assertRecordOwnership(updated as ArtifactRecord, validOwnerId),
    };
  }
}
