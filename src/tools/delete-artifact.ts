import "server-only";
import type { ArtifactStorageAdapter } from "@/lib/artifacts/storage";
import { ToolError } from "@/tools/errors";
import {
  type DeleteArtifactInput,
  type DeleteArtifactOutput,
  deleteArtifactInputSchema,
  deleteArtifactOutputSchema,
} from "@/tools/schemas";
import type { AgentTool } from "@/tools/types";

export interface DeleteArtifactToolOptions {
  storageFactory?: () => ArtifactStorageAdapter;
}

export function createDeleteArtifactTool(
  options: DeleteArtifactToolOptions = {}
): AgentTool<DeleteArtifactInput, DeleteArtifactOutput> {
  return {
    id: "delete_artifact",
    name: "Protected Artifact Deletion",
    description:
      "Protected destructive action for deleting a generated artifact. Disabled for autonomous execution until explicit human approval lifecycle is enabled.",
    inputSchema: deleteArtifactInputSchema,
    outputSchema: deleteArtifactOutputSchema,
    riskLevel: "destructive",
    requiresApproval: true,
    async execute(input, context) {
      const parsed = deleteArtifactInputSchema.parse(input);

      if (options.storageFactory) {
        const storage = options.storageFactory();
        const existing = await storage.getArtifactMetadata(
          context.ownerId,
          parsed.artifactId
        );
        if (!existing) {
          throw new ToolError({
            code: "PERMISSION_DENIED",
            message: "Target artifact does not exist or belongs to another workspace.",
            retryable: false,
            toolId: "delete_artifact",
            invocationId: context.invocationId,
            httpStatus: 403,
          });
        }
      }

      // Never execute destructive deletion autonomously in Checkpoint 04.
      throw new ToolError({
        code: "APPROVAL_REQUIRED",
        message:
          "Artifact deletion requires explicit human approval and is disabled until the approval lifecycle is implemented.",
        retryable: false,
        toolId: "delete_artifact",
        invocationId: context.invocationId,
        httpStatus: 403,
      });
    },
  };
}
