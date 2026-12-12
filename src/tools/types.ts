import type { z } from "zod";

export type ToolId =
  | "web_search"
  | "read_webpage"
  | "read_knowledge"
  | "generate_spreadsheet"
  | "generate_report"
  | "delete_artifact"
  | (string & {});

export type ToolRiskLevel = "read" | "write" | "destructive";

export type ToolResultStatus =
  | "success"
  | "invalid_input"
  | "permission_denied"
  | "approval_required"
  | "temporary_failure"
  | "permanent_failure"
  | "timeout"
  | "cancelled"
  | "invalid_output";

export interface ToolEvidenceReference {
  sourceUrl: string | null;
  excerpt?: string;
  verificationMethod:
    | "url_fetch"
    | "search_extract"
    | "schema_check"
    | "cross_reference"
    | "manual_review"
    | "other";
  verificationStatus:
    | "unverified"
    | "verified"
    | "contradicted"
    | "stale"
    | "failed";
  retrievedAt: string;
  isDiscoveryOnly?: boolean;
}

export interface AuthorizedAgentConfig {
  agentId: string;
  enabledTools: readonly string[];
  permissions?: Record<string, unknown>;
  instructions?: string;
  knowledgeContext?: Record<string, unknown>;
  runSnapshot?: Record<string, unknown> | null;
}

export interface ToolExecutionContext {
  ownerId: string;
  runId: string;
  agentConfig: AuthorizedAgentConfig;
  currentStage: string;
  invocationId: string;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
  idempotencyKey?: string;
}

export interface ToolExecuteOutcome<TOutput> {
  data: TOutput;
  evidenceReferences?: ToolEvidenceReference[];
  metadata?: Record<string, unknown>;
}

export interface AgentTool<TInput = unknown, TOutput = unknown> {
  readonly id: ToolId;
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodType<TInput>;
  readonly outputSchema: z.ZodType<TOutput>;
  readonly riskLevel: ToolRiskLevel;
  readonly requiresApproval: boolean;
  readonly allowedStages?: readonly string[];
  execute(
    input: TInput,
    context: ToolExecutionContext
  ): Promise<ToolExecuteOutcome<TOutput>>;
}

export interface ToolErrorDetail {
  code: string;
  message: string;
  retryable: boolean;
  toolId: string;
  invocationId: string;
  retryAfterMs?: number | null;
}

export interface ToolResult<TOutput = unknown> {
  toolId: string;
  invocationId: string;
  status: ToolResultStatus;
  data: TOutput | null;
  durationMs: number;
  attemptCount: number;
  error: ToolErrorDetail | null;
  evidenceReferences: ToolEvidenceReference[];
  metadata: Record<string, unknown>;
}

export interface ToolMetadataDescriptor {
  id: string;
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  allowedStages: readonly string[] | null;
  inputJsonSchema: Record<string, unknown>;
}
