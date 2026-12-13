import { z } from "zod";
import type {
  HarnessExecutionStage,
  HarnessStrategy,
} from "@/core/harness/configuration";
import type { ExtendedUsageCounters } from "@/core/resources/usage-tracker";
import type {
  EvidenceCategory,
  VerificationStatus,
} from "@/core/verification/schemas";
import type { WorkspaceApprovalRecordDto } from "@/lib/approvals/schemas";
import type { ArtifactStatus } from "@/types/artifact";
import type { VerificationStatus as EvidenceRowStatus } from "@/types/evidence";
import type { RunStatus } from "@/types/run";

import { MAX_OBJECTIVE_CHARS } from "@/core/harness/schemas";

export const MIN_OBJECTIVE_CHARS = 2;
export { MAX_OBJECTIVE_CHARS };
export const MAX_USER_INPUT_CHARS = 4000;
export const MAX_RUN_API_BODY_BYTES = 64 * 1024;

export const PRIVILEGED_RUN_SUBMISSION_KEYS = [
  "ownerId",
  "owner_id",
  "snapshot",
  "agentDefinitionSnapshot",
  "agent_definition_snapshot",
  "enabledTools",
  "enabled_tools",
  "enabledSkills",
  "enabled_skills",
  "permissions",
  "modelId",
  "modelConfig",
  "model_config",
  "resourceConfig",
  "resource_config",
  "executionMode",
  "execution_mode",
  "verificationBypass",
  "verification_bypass",
  "verificationReport",
  "verification_report",
  "approvalStatus",
  "approval_status",
  "status",
  "harnessConfig",
  "harness_config",
] as const;

export const createRunSubmissionSchema = z
  .object({
    agentId: z.string().uuid("A valid saved agent ID is required."),
    objective: z
      .string()
      .trim()
      .min(
        MIN_OBJECTIVE_CHARS,
        `Objective must be at least ${MIN_OBJECTIVE_CHARS} characters.`
      )
      .max(
        MAX_OBJECTIVE_CHARS,
        `Objective must be at most ${MAX_OBJECTIVE_CHARS} characters.`
      ),
    clientSubmissionId: z.string().uuid().optional(),
  })
  .strict();

export type CreateRunSubmission = z.infer<typeof createRunSubmissionSchema>;

export const submitRunInputSchema = z
  .object({
    answer: z
      .string()
      .trim()
      .min(1, "Response cannot be empty.")
      .max(
        MAX_USER_INPUT_CHARS,
        `Response must be at most ${MAX_USER_INPUT_CHARS} characters.`
      ),
  })
  .strict();

export type SubmitRunInputPayload = z.infer<typeof submitRunInputSchema>;

export function findUnexpectedPrivilegedRunFields(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return [];
  }
  const obj = raw as Record<string, unknown>;
  return PRIVILEGED_RUN_SUBMISSION_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(obj, key)
  );
}

export type TimelineEventCategory =
  | "lifecycle"
  | "planning"
  | "model"
  | "tool"
  | "harness"
  | "context"
  | "intelligence"
  | "recovery"
  | "resource"
  | "verification"
  | "safety"
  | "approval";

export interface WorkspaceEventDto {
  id: string;
  runId: string;
  sequence: number;
  eventType: string;
  category: TimelineEventCategory;
  message: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WorkspacePlanStepView {
  id: string;
  title: string;
  expectedTools: string[];
  status: "pending" | "completed" | "failed" | "blocked";
  stepSequence: number | null;
}

export interface WorkspaceContextHealthMetrics {
  optimizationCount: number;
  latestEstimatedBefore: number | null;
  latestEstimatedAfter: number | null;
  latestReductionPercentage: number | null;
  latestActualInputTokens: number | null;
  removedDuplicateObservations: number;
  compactedObservationCount: number;
  retainedObservationCount: number;
  selectedEvidenceCount: number;
  budgetWarningsCount: number;
}

export interface WorkspaceAdaptationEntry {
  previousVersion: number;
  newVersion: number;
  trigger: string;
  reason: string;
  changedFields: string[];
  timestamp: string;
}

export interface WorkspaceIntelligenceSummary {
  blockedActionsCount: number;
  blockedActions: Array<{
    actionName: string;
    failureCount: number;
    reason: string;
    blockedAt: string;
  }>;
  loopDetectionCount: number;
  replanCount: number;
  pendingReplan: {
    trigger: string;
    reason: string;
    requestedAt: string;
  } | null;
  intelligenceMessages: Array<{
    eventType: string;
    message: string;
    createdAt: string;
  }>;
}

export interface WorkspaceRecoverySummary {
  latestCheckpointSequence: number;
  latestCheckpointAt: string | null;
  completedStepIndex: number;
  recoveryOperationsUsed: number;
  interruptedOperationsDetected: number;
  expiredLeasesRecovered: number;
  reusedArtifacts: Array<{
    artifactId: string;
    filename: string;
  }>;
  outcomeUnknownCount: number;
  recoveryRequired: boolean;
  lastRecoveryMessage: string | null;
}

export interface WorkspaceResourceLimitsDto {
  maxSteps: number;
  maxSearches: number;
  maxWebpageReads: number;
  maxToolExecutionMs: number;
  maxModelCalls: number;
  maxPhysicalModelAttempts: number;
  maxPhysicalToolAttempts: number;
  maxRecoveryOperations: number;
  maxReplans: number;
  maxTotalTokens: number;
  maxArtifactBytesPerFile: number;
  maxTotalArtifactBytes: number;
}

export interface WorkspaceResourceSummary {
  usage: ExtendedUsageCounters;
  limits: WorkspaceResourceLimitsDto;
  sessionActiveRuns: number;
  sessionMaxActiveRuns: number;
  quotaNotices: string[];
}

export interface WorkspaceEvidenceDto {
  id: string;
  sourceUrl: string | null;
  sourceTitle: string | null;
  category: EvidenceCategory | "unknown";
  verificationStatus: EvidenceRowStatus;
  verificationMethod: string;
  excerpt: string;
  truncated: boolean;
  retrievedAt: string;
}

export interface WorkspaceVerificationSummary {
  status: VerificationStatus;
  checkedAt: string;
  counts: {
    requiredCriteriaEvaluated: number;
    criteriaSatisfied: number;
    criteriaFailed: number;
    unverifiedCriteria: number;
    claimsChecked: number;
    unsupportedClaims: number;
    sourcesRetrieved: number;
    artifactsValidated: number;
  };
  criteria: Array<{
    criterionId: string;
    description: string;
    required: boolean;
    status: VerificationStatus;
    reason: string;
  }>;
  issues: Array<{
    severity: "error" | "warning" | "info";
    code: string;
    message: string;
  }>;
  artifacts: Array<{
    artifactId: string;
    filename: string;
    fileFormat: string;
    status: VerificationStatus;
    structuralValid: boolean;
    formulaInjectionSafe: boolean;
    rowCount: number | null;
    issues: string[];
  }>;
}

export interface WorkspaceSafetySummary {
  allowDestructiveActions: false;
  policyViolationCount: number;
  unsafeActionsBlockedCount: number;
  incidents: Array<{
    eventType: string;
    message: string;
    createdAt: string;
  }>;
}

export interface WorkspaceArtifactDto {
  id: string;
  fileName: string;
  fileFormat: string;
  mimeType: string;
  fileSize: number;
  status: ArtifactStatus;
  createdAt: string;
}

export interface WorkspaceApprovalSummary {
  approvalId: string | null;
  toolId: string;
  targetResource: string;
  targetFileName: string | null;
  targetFileFormat: string | null;
  summary: string;
  requestReason: string | null;
  consequenceSummary: string | null;
  status: string;
  executionStatus: string | null;
  outcomeSummary: string | null;
  requiresManualReview: boolean;
  expiresAt: string | null;
  requestedAt: string;
}

export interface WorkspaceRuntimeConfigDto {
  version: number;
  strategy: HarnessStrategy;
  executionStage: HarnessExecutionStage;
  activeTools: string[];
  activeSkills: string[];
  contextPolicy: {
    targetTokens: number;
    maxOutputTokensReserve: number;
    retainRecentObservations: number;
    compactionEnabled: boolean;
    protectOriginalObjective: true;
  };
  verificationRequirements: string[];
  adaptationPolicy: {
    loopDetectionEnabled: boolean;
    maxSameActionFailures: number;
    replanningEnabled: boolean;
    maxReplansPerRun: number;
  };
}

export interface WorkspaceRunDetail {
  id: string;
  agentId: string;
  agentName: string;
  agentTemplateId: string | null;
  agentDefinitionVersion: number;
  agentOutputFormat: "spreadsheet" | "markdown";
  enabledTools: string[];
  enabledSkills: string[];
  objective: string;
  status: RunStatus;
  currentStage: string;
  cancellationRequested: boolean;
  hasActiveLease: boolean;
  isPossiblyInterrupted: boolean;
  plan: {
    objective: string;
    steps: WorkspacePlanStepView[];
    revised: boolean;
    revisionReason: string | null;
  } | null;
  runtimeHarnessConfig: WorkspaceRuntimeConfigDto | null;
  contextHealth: WorkspaceContextHealthMetrics;
  adaptationHistory: WorkspaceAdaptationEntry[];
  intelligence: WorkspaceIntelligenceSummary;
  recovery: WorkspaceRecoverySummary;
  resources: WorkspaceResourceSummary;
  evidence: WorkspaceEvidenceDto[];
  verification: WorkspaceVerificationSummary | null;
  safety: WorkspaceSafetySummary;
  artifacts: WorkspaceArtifactDto[];
  approvals: WorkspaceApprovalRecordDto[];
  pendingQuestion: {
    question: string;
    requestedAt: string;
    stepSequence: number;
  } | null;
  pendingApproval: WorkspaceApprovalSummary | null;
  errorSummary: string | null;
  lastCompletionRejectionReason: string | null;
  events: WorkspaceEventDto[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface WorkspaceRunSummary {
  id: string;
  agentId: string;
  objective: string;
  status: RunStatus;
  currentStage: string;
  totalSteps: number;
  harnessConfigVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceAgentContext {
  id: string;
  name: string;
  description: string;
  templateId: string | null;
  modelProvider: "gemini";
  modelId: string;
  outputFormat: "spreadsheet" | "markdown";
  enabledTools: string[];
  enabledSkills: string[];
  definitionVersion: number;
  updatedAt: string;
}

export interface WorkspaceInitialData {
  agent: WorkspaceAgentContext;
  runs: WorkspaceRunSummary[];
  selectedRun: WorkspaceRunDetail | null;
}

export interface AdvanceWorkspaceRunResult {
  outcome: string;
  message: string;
  retryAfterMs?: number;
  run: WorkspaceRunDetail;
}
