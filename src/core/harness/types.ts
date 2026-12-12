import type { RunRecord, RunStatus } from "@/types/run";

export type ExecutionStage =
  | "understanding"
  | "planning"
  | "executing"
  | "evaluating"
  | "finalizing";

export type SupportedOutputFormatType = "spreadsheet" | "markdown";

export interface AgentModelConfig {
  provider: "gemini";
  modelId?: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface AgentOutputFormatConfig {
  type: SupportedOutputFormatType;
}

export interface AgentPermissionConfig {
  allowDestructiveActions: boolean;
}

export interface BudgetLimits {
  maxSteps: number;
  maxSearches: number;
  maxWebpageReads: number;
  maxToolExecutionMs: number;
  maxModelCalls: number;
}

export interface UsageCounters {
  stepsExecuted: number;
  logicalToolCalls: number;
  toolAttempts: number;
  searchesUsed: number;
  webpageReadsUsed: number;
  modelCalls: number;
  modelAttempts: number;
  cumulativeToolDurationMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AgentDefinition {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  instructions: string;
  knowledgeContext: Record<string, unknown>;
  modelConfig: AgentModelConfig;
  enabledTools: string[];
  enabledSkills: string[];
  outputFormat: AgentOutputFormatConfig;
  successCriteria: string[];
  permissions: AgentPermissionConfig;
  resourceConfig: BudgetLimits;
  definitionVersion: number;
}

export interface TaskAnalysis {
  objective: string;
  requiredOutcome: string;
  relevantContextSummary: string;
  missingInformation: string[];
  applicableTools: string[];
  expectedDeliverable: SupportedOutputFormatType;
  derivedSuccessCriteria: string[];
}

export interface PlanStep {
  id: string;
  title: string;
  expectedTools: string[];
}

export interface AgentPlan {
  objective: string;
  steps: PlanStep[];
}

export interface BoundedObservation {
  stepSequence: number;
  actionName: string;
  status: "completed" | "failed" | "skipped" | "approval_required";
  summary: string;
  untrustedDataExcerpt?: string;
  artifactId?: string;
  truncated?: boolean;
}

export interface PendingUserQuestion {
  question: string;
  requestedAt: string;
  stepSequence: number;
}

export interface PendingApprovalRequest {
  toolId: string;
  targetResource: string;
  summary: string;
  requestedAt: string;
}

export interface RunTaskState {
  analysis: TaskAnalysis | null;
  plan: AgentPlan | null;
  observations: BoundedObservation[];
  userInputs: Array<{ question: string; answer: string; receivedAt: string }>;
  pendingQuestion: PendingUserQuestion | null;
  pendingApproval: PendingApprovalRequest | null;
  generatedArtifactIds: string[];
  lastCompletionRejectionReason: string | null;
}

export interface StartRunInput {
  ownerId: string;
  agentId: string;
  userRequest: string;
}

export interface AuthorizedExecutionContext {
  ownerId: string;
  abortSignal?: AbortSignal;
  leaseTtlSeconds?: number;
}

export interface AdvanceResult {
  run: RunRecord;
  outcome:
    | "planned"
    | "tool_executed"
    | "awaiting_input"
    | "awaiting_approval"
    | "completion_rejected"
    | "completed"
    | "partially_completed"
    | "stopped"
    | "paused"
    | "failed"
    | "lease_conflict";
  stepId: string | null;
  message: string;
}

export interface AgentOrchestrator {
  startRun(input: StartRunInput): Promise<RunRecord>;
  advanceRun(
    runId: string,
    context: AuthorizedExecutionContext
  ): Promise<AdvanceResult>;
  submitUserInput(
    runId: string,
    ownerId: string,
    answer: string
  ): Promise<RunRecord>;
  getRun(runId: string, ownerId: string): Promise<RunRecord>;
  requestStop(runId: string, ownerId: string): Promise<RunRecord>;
  requestPause(runId: string, ownerId: string): Promise<RunRecord>;
}

export type { RunStatus };
