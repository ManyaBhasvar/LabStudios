import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeArtifactFilename } from "@/lib/artifacts/security";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { DatabaseError } from "@/lib/database/errors";
import { getRunForOwner } from "@/lib/database/runs";
import type { ArtifactRecord } from "@/types/artifact";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MIME_SPREADSHEET =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MIME_MARKDOWN = "text/markdown; charset=utf-8";

export interface AuthorizedArtifactDownload {
  artifact: ArtifactRecord;
  safeFilename: string;
  contentType: string;
  bytes: Uint8Array;
}

export function resolveArtifactDownloadHeadersSpec(artifact: {
  file_name: string;
  file_format: string;
  mime_type?: string | null;
}): {
  safeFilename: string;
  contentType: string;
} {
  const fmt = artifact.file_format.toLowerCase();
  const isSpreadsheet =
    fmt === "xlsx" ||
    fmt === "spreadsheet" ||
    artifact.file_name.toLowerCase().endsWith(".xlsx");

  if (isSpreadsheet) {
    return {
      safeFilename: sanitizeArtifactFilename(
        artifact.file_name,
        ".xlsx",
        "agent-deliverable"
      ),
      contentType: MIME_SPREADSHEET,
    };
  }

  return {
    safeFilename: sanitizeArtifactFilename(
      artifact.file_name,
      ".md",
      "agent-report"
    ),
    contentType: MIME_MARKDOWN,
  };
}

export async function downloadAuthorizedArtifactForOwner(
  client: SupabaseClient,
  ownerId: string,
  artifactId: string,
  artifactStorage?: PrivateArtifactStorageService
): Promise<AuthorizedArtifactDownload> {
  if (!UUID_REGEX.test(artifactId)) {
    throw new DatabaseError("NOT_FOUND", "Target artifact was not found.", 404);
  }

  const storage = artifactStorage ?? new PrivateArtifactStorageService(client);
  const metadata = await storage.getArtifactMetadata(ownerId, artifactId);
  if (!metadata) {
    throw new DatabaseError("NOT_FOUND", "Target artifact was not found.", 404);
  }

  const run = await getRunForOwner(client, ownerId, metadata.run_id);
  if (!run) {
    throw new DatabaseError(
      "NOT_FOUND",
      "Associated workspace run was not found.",
      404
    );
  }

  if (metadata.status === "deleted") {
    throw new DatabaseError(
      "CONFLICT",
      "Artifact has been permanently deleted and is no longer available for download.",
      410
    );
  }

  if (metadata.status !== "ready") {
    throw new DatabaseError(
      "CONFLICT",
      `Artifact is currently "${metadata.status}" and is not available for download.`,
      409
    );
  }

  const { safeFilename, contentType } =
    resolveArtifactDownloadHeadersSpec(metadata);

  let downloaded: { artifact: ArtifactRecord; bytes: Uint8Array };
  try {
    downloaded = await storage.downloadArtifact(ownerId, artifactId);
  } catch {
    throw new DatabaseError(
      "NOT_FOUND",
      "Stored artifact object could not be retrieved from private storage.",
      404
    );
  }

  return {
    artifact: downloaded.artifact,
    safeFilename,
    contentType,
    bytes: downloaded.bytes,
  };
}
