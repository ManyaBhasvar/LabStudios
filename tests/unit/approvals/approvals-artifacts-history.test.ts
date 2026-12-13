import { describe, expect, it } from "vitest";
import { verifyExactApprovalBinding, computeApprovalActionHash, canonicalizeProtectedPayload } from "@/core/approvals/action-binding";
import {
  buildRunApprovalDtos,
  deriveApprovalOutcomeSummary,
} from "@/lib/approvals/approval-read-model";
import {
  approvalDecisionSubmissionSchema,
  findUnexpectedPrivilegedApprovalFields,
} from "@/lib/approvals/schemas";
import { resolveArtifactDownloadHeadersSpec } from "@/lib/artifacts/download-service";
import { sanitizeArtifactFilename } from "@/lib/artifacts/security";
import { buildWorkspaceDashboardDataFromRecords } from "@/lib/dashboard/aggregation";
import {
  buildRunHistoryFromRecords,
  type RawHistoryAgentRow,
  type RawHistoryArtifactRow,
  type RawHistoryRunRow,
} from "@/lib/runs/history-read-model";
import { isRunAdvanceableStatus, isRunTerminalStatus } from "@/lib/runs/client";
import type { ApprovalRecord } from "@/types/approval";
import type { ArtifactRecord } from "@/types/artifact";

describe("Checkpoint 13 — Approvals, Downloads & History Unit Tests", () => {
  const ownerId = "00000000-0000-4000-8000-000000000101";
  const otherOwnerId = "00000000-0000-4000-8000-000000000202";
  const agentId = "00000000-0000-4000-8000-000000000303";
  const runId = "00000000-0000-4000-8000-000000000404";
  const artifactId = "00000000-0000-4000-8000-000000000505";

  function makeArtifact(overrides: Partial<ArtifactRecord> = {}): ArtifactRecord {
    return {
      id: artifactId,
      owner_id: ownerId,
      run_id: runId,
      file_name: "draft-notes.md",
      file_format: "md",
      mime_type: "text/markdown",
      storage_reference: `owners/${ownerId}/runs/${runId}/inv-draft-notes.md`,
      file_size: 2048,
      status: "ready",
      created_at: "2026-12-13T04:00:00.000Z",
      ...overrides,
    };
  }

  function makeApproval(overrides: Partial<ApprovalRecord> = {}): ApprovalRecord {
    const payload = { artifactId, reason: "Remove superseded draft" };
    const canonical = canonicalizeProtectedPayload("delete_artifact", payload);
    const hash = computeApprovalActionHash({
      ownerId,
      runId,
      protectedAction: "delete_artifact",
      targetResource: artifactId,
      canonicalPayload: canonical,
    });
    return {
      id: "00000000-0000-4000-8000-000000000606",
      owner_id: ownerId,
      run_id: runId,
      protected_action: "delete_artifact",
      target_resource: artifactId,
      action_payload: canonical,
      action_hash: hash,
      status: "pending",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      decided_at: null,
      consumed_at: null,
      idempotency_key: "idem-1",
      operation_id: null,
      decision_reason: null,
      execution_status: "not_started",
      execution_error: null,
      created_at: "2026-12-13T04:01:00.000Z",
      ...overrides,
    };
  }

  it("enforces strict approval decision schema and rejects client-supplied privileged fields", () => {
    expect(
      approvalDecisionSubmissionSchema.safeParse({ decision: "approved" }).success
    ).toBe(true);
    expect(
      approvalDecisionSubmissionSchema.safeParse({
        decision: "rejected",
        reason: "Keep file for citation check.",
      }).success
    ).toBe(true);
    expect(
      approvalDecisionSubmissionSchema.safeParse({
        decision: "pending",
      }).success
    ).toBe(false);
    expect(
      approvalDecisionSubmissionSchema.safeParse({
        decision: "approved",
        targetResource: "override-id",
      }).success
    ).toBe(false);

    const tampered = findUnexpectedPrivilegedApprovalFields({
      decision: "approved",
      ownerId: otherOwnerId,
      storage_reference: "owners/evil/file.xlsx",
      protectedAction: "delete_artifact",
      actionHash: "fake",
    });
    expect(tampered).toEqual(
      expect.arrayContaining([
        "ownerId",
        "storage_reference",
        "protectedAction",
        "actionHash",
      ])
    );
  });

  it("projects sanitized approval DTOs without leaking storage paths or action hashes", () => {
    const dtos = buildRunApprovalDtos({
      approvals: [makeApproval()],
      artifacts: [makeArtifact()],
    });
    expect(dtos).toHaveLength(1);
    const dto = dtos[0];
    expect(dto.targetArtifact?.fileName).toBe("draft-notes.md");
    expect(dto.riskCategory).toBe("destructive");
    expect(dto.status).toBe("pending");
    expect(dto.consequenceSummary).toContain("draft-notes.md");

    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain("storage_reference");
    expect(serialized).not.toContain(`owners/${ownerId}`);
    expect(serialized).not.toContain(makeApproval().action_hash);
  });

  it("classifies pending, rejected, expired, succeeded, failed, and outcome_unknown states accurately", () => {
    const expiredClock = deriveApprovalOutcomeSummary({
      approval: makeApproval({
        status: "pending",
        expires_at: "2020-01-01T00:00:00.000Z",
      }),
      targetFileName: "draft-notes.md",
    });
    expect(expiredClock.outcomeSummary).toContain("expired");
    expect(expiredClock.requiresManualReview).toBe(false);

    const rejected = deriveApprovalOutcomeSummary({
      approval: makeApproval({ status: "rejected" }),
      targetFileName: "draft-notes.md",
    });
    expect(rejected.outcomeSummary).toContain("preserved");

    const succeeded = deriveApprovalOutcomeSummary({
      approval: makeApproval({
        status: "consumed",
        execution_status: "succeeded",
      }),
      targetFileName: "draft-notes.md",
    });
    expect(succeeded.outcomeSummary).toContain("permanently removed");
    expect(succeeded.requiresManualReview).toBe(false);

    const uncertain = deriveApprovalOutcomeSummary({
      approval: makeApproval({
        status: "consumed",
        execution_status: "outcome_unknown",
      }),
      targetFileName: "draft-notes.md",
    });
    expect(uncertain.outcomeSummary).toContain("uncertain");
    expect(uncertain.requiresManualReview).toBe(true);
  });

  it("rejects tampered exact approval bindings and cross-owner mismatches", () => {
    const app = makeApproval();
    expect(
      verifyExactApprovalBinding(app, {
        ownerId,
        runId,
        protectedAction: "delete_artifact",
        targetResource: artifactId,
      }).valid
    ).toBe(true);

    expect(
      verifyExactApprovalBinding(app, {
        ownerId: otherOwnerId,
        runId,
        protectedAction: "delete_artifact",
        targetResource: artifactId,
      }).valid
    ).toBe(false);

    expect(
      verifyExactApprovalBinding(app, {
        ownerId,
        runId,
        protectedAction: "delete_artifact",
        targetResource: "00000000-0000-4000-8000-000000000999",
      }).valid
    ).toBe(false);
  });

  it("sanitizes download filenames and resolves strict XLSX & Markdown MIME headers", () => {
    expect(
      sanitizeArtifactFilename(
        "../../secret\r\nContent-Type: text/html\\report.md",
        ".md",
        "fallback"
      )
    ).toBe("report.md");

    const xlsxSpec = resolveArtifactDownloadHeadersSpec({
      file_name: "../evil\npath/scholarship-discovery-results.xlsx",
      file_format: "xlsx",
    });
    expect(xlsxSpec.safeFilename).toBe("scholarship-discovery-results.xlsx");
    expect(xlsxSpec.contentType).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    const mdSpec = resolveArtifactDownloadHeadersSpec({
      file_name: "analysis\0<script>.md",
      file_format: "md",
    });
    expect(mdSpec.safeFilename).toBe("analysis-script.md");
    expect(mdSpec.contentType).toBe("text/markdown; charset=utf-8");
  });

  it("filters run history by owner, agent, status, and search while preserving immutable snapshots and terminal limits", () => {
    const agents: RawHistoryAgentRow[] = [
      {
        id: agentId,
        owner_id: ownerId,
        name: "Renamed Agent Current",
        output_format: { type: "markdown" },
      },
      {
        id: "00000000-0000-4000-8000-000000000999",
        owner_id: otherOwnerId,
        name: "Foreign Agent",
        output_format: { type: "spreadsheet" },
      },
    ];

    const runs: RawHistoryRunRow[] = [
      {
        id: runId,
        owner_id: ownerId,
        agent_id: agentId,
        agent_definition_snapshot: {
          name: "Historical Snapshot Name",
          output_format: { type: "spreadsheet" },
        },
        user_request: "Discover 2026 STEM scholarships and produce workbook",
        status: "completed",
        current_stage: "finalizing",
        total_steps: 4,
        harness_config_version: 3,
        verification_report: { status: "verified" },
        started_at: "2026-12-13T03:00:00.000Z",
        completed_at: "2026-12-13T03:00:45.000Z",
        created_at: "2026-12-13T03:00:00.000Z",
        updated_at: "2026-12-13T03:00:45.000Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000405",
        owner_id: ownerId,
        agent_id: agentId,
        agent_definition_snapshot: {
          name: "Paused Research Agent",
          output_format: { type: "markdown" },
        },
        user_request: "Compare university grants",
        status: "paused",
        current_stage: "extract",
        total_steps: 2,
        harness_config_version: 2,
        verification_report: null,
        started_at: "2026-12-13T03:10:00.000Z",
        completed_at: null,
        created_at: "2026-12-13T03:10:00.000Z",
        updated_at: "2026-12-13T03:10:20.000Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000406",
        owner_id: otherOwnerId,
        agent_id: "00000000-0000-4000-8000-000000000999",
        agent_definition_snapshot: { name: "Foreign Agent" },
        user_request: "Secret foreign run",
        status: "completed",
        current_stage: "finalizing",
        total_steps: 1,
        harness_config_version: 1,
        verification_report: null,
        started_at: null,
        completed_at: null,
        created_at: "2026-12-13T03:15:00.000Z",
        updated_at: "2026-12-13T03:15:00.000Z",
      },
    ];

    const artifacts: RawHistoryArtifactRow[] = [
      { id: "a1", owner_id: ownerId, run_id: runId, status: "ready" },
      { id: "a2", owner_id: ownerId, run_id: runId, status: "deleted" },
      { id: "a3", owner_id: otherOwnerId, run_id: "00000000-0000-4000-8000-000000000406", status: "ready" },
    ];

    const all = buildRunHistoryFromRecords({ ownerId, agents, runs, artifacts });
    expect(all.totalOwnerRuns).toBe(2);
    expect(all.items.map((r) => r.status)).toEqual(["paused", "completed"]);
    // Immutable snapshot preserved rather than using mutable current agent name/format!
    expect(all.items[1].agentName).toBe("Historical Snapshot Name");
    expect(all.items[1].outputFormat).toBe("spreadsheet");
    expect(all.items[1].availableArtifactCount).toBe(1);
    expect(all.items[1].deletedArtifactCount).toBe(1);

    const filteredStatus = buildRunHistoryFromRecords({
      ownerId,
      agents,
      runs,
      artifacts,
      filters: { status: "completed", search: "STEM" },
    });
    expect(filteredStatus.totalMatchingRuns).toBe(1);
    expect(filteredStatus.items[0].id).toBe(runId);

    // Dashboard excludes deleted artifacts from availability count too
    const dash = buildWorkspaceDashboardDataFromRecords({
      ownerId,
      sessionExpiresAt: null,
      agents: [
        {
          id: agentId,
          owner_id: ownerId,
          name: "Agent",
          description: "",
          output_format: { type: "spreadsheet" },
          enabled_tools: [],
          template_id: null,
          definition_version: 1,
          created_at: "2026-12-13T03:00:00.000Z",
          updated_at: "2026-12-13T03:00:00.000Z",
        },
      ],
      runs: runs.slice(0, 2).map((r) => ({
        id: r.id,
        owner_id: r.owner_id,
        agent_id: r.agent_id,
        user_request: r.user_request,
        status: r.status,
        current_stage: r.current_stage,
        started_at: r.started_at,
        completed_at: r.completed_at,
        created_at: r.created_at,
      })),
      artifacts,
    });
    expect(dash.stats.availableArtifacts).toBe(1);

    // Terminal run cannot resume/advance
    expect(isRunTerminalStatus("completed")).toBe(true);
    expect(isRunTerminalStatus("stopped")).toBe(true);
    expect(isRunAdvanceableStatus("completed")).toBe(false);
    expect(isRunAdvanceableStatus("awaiting_approval")).toBe(false);
  });
});
