import type { WorkspaceApprovalRecordDto } from "@/lib/approvals/schemas";
import type { ApprovalRecord } from "@/types/approval";
import type { ArtifactRecord } from "@/types/artifact";

function extractRequestReason(payload: Record<string, unknown> | null): string {
  if (payload && typeof payload.reason === "string" && payload.reason.trim()) {
    return payload.reason.trim().slice(0, 240);
  }
  return "Artifact deletion requested by agent step.";
}

export function deriveApprovalOutcomeSummary(params: {
  approval: Pick<
    ApprovalRecord,
    "status" | "execution_status" | "expires_at" | "protected_action"
  >;
  targetFileName: string | null;
}): {
  outcomeSummary: string;
  requiresManualReview: boolean;
} {
  const { approval, targetFileName } = params;
  const label = targetFileName ? `"${targetFileName}"` : "the target artifact";
  const isClockExpired =
    approval.status === "pending" &&
    Date.parse(approval.expires_at) <= Date.now();

  if (approval.status === "expired" || isClockExpired) {
    return {
      outcomeSummary: `Approval expired before authorization — ${label} remains preserved.`,
      requiresManualReview: false,
    };
  }

  if (approval.status === "rejected") {
    return {
      outcomeSummary: `Approval rejected — ${label} preserved and duplicate replay blocked.`,
      requiresManualReview: false,
    };
  }

  if (approval.status === "pending") {
    return {
      outcomeSummary: `Pending explicit human decision before deleting ${label}.`,
      requiresManualReview: false,
    };
  }

  // Approved or consumed
  if (approval.execution_status === "succeeded") {
    return {
      outcomeSummary: `Approved deletion completed — ${label} permanently removed and unavailable for download.`,
      requiresManualReview: false,
    };
  }

  if (approval.execution_status === "outcome_unknown") {
    return {
      outcomeSummary: `Action outcome uncertain — deletion for ${label} requires manual verification before continuing.`,
      requiresManualReview: true,
    };
  }

  if (approval.execution_status === "failed") {
    return {
      outcomeSummary: `Approved deletion failed — verify storage state for ${label} before continuing.`,
      requiresManualReview: true,
    };
  }

  if (approval.execution_status === "started") {
    return {
      outcomeSummary: `Approval granted — deletion in progress for ${label}.`,
      requiresManualReview: true,
    };
  }

  return {
    outcomeSummary: `Approval granted — deletion queued for ${label}.`,
    requiresManualReview: false,
  };
}

export function buildRunApprovalDtos(params: {
  approvals: readonly ApprovalRecord[];
  artifacts: readonly ArtifactRecord[];
}): WorkspaceApprovalRecordDto[] {
  const artifactById = new Map<string, ArtifactRecord>();
  for (const art of params.artifacts) {
    artifactById.set(art.id, art);
  }

  return params.approvals.map((app) => {
    const targetArtifact = artifactById.get(app.target_resource) ?? null;
    const targetName = targetArtifact?.file_name ?? null;
    const { outcomeSummary, requiresManualReview } = deriveApprovalOutcomeSummary({
      approval: app,
      targetFileName: targetName,
    });

    const isClockExpired =
      app.status === "pending" && Date.parse(app.expires_at) <= Date.now();

    return {
      id: app.id,
      runId: app.run_id,
      protectedAction: app.protected_action,
      actionDescription:
        app.protected_action === "delete_artifact"
          ? "Permanently delete a generated artifact from private storage"
          : `Execute protected action ${app.protected_action}`,
      riskCategory: "destructive",
      targetResource: app.target_resource,
      targetArtifact: targetArtifact
        ? {
            id: targetArtifact.id,
            fileName: targetArtifact.file_name,
            fileFormat: targetArtifact.file_format,
            fileSize: targetArtifact.file_size,
            status: targetArtifact.status,
          }
        : null,
      requestReason: extractRequestReason(app.action_payload),
      consequenceSummary: targetArtifact
        ? `Approving permanently removes "${targetArtifact.file_name}" (${targetArtifact.file_format.toUpperCase()}) from private storage and disables future downloads. Metadata remains audited as deleted.`
        : "Approving permanently deletes the target artifact from private storage and disables future downloads.",
      status: isClockExpired ? "expired" : app.status,
      executionStatus: app.execution_status,
      outcomeSummary,
      requiresManualReview,
      decisionReason: app.decision_reason,
      createdAt: app.created_at,
      expiresAt: app.expires_at,
      decidedAt: app.decided_at,
      consumedAt: app.consumed_at,
    };
  });
}
