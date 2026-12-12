import { z } from "zod";

export const RUN_STATUSES = [
  "pending",
  "running",
  "paused",
  "awaiting_input",
  "awaiting_approval",
  "completed",
  "partially_completed",
  "stopped",
  "failed",
] as const;

export const runStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const RUN_STEP_STATUSES = [
  "pending",
  "running",
  "completed",
  "failed",
  "skipped",
] as const;

export const runStepStatusSchema = z.enum(RUN_STEP_STATUSES);
export type RunStepStatus = z.infer<typeof runStepStatusSchema>;

export interface RunRecord {
  id: string;
  owner_id: string;
  agent_id: string;
  agent_definition_snapshot: Record<string, unknown>;
  user_request: string;
  status: RunStatus;
  current_stage: string;
  harness_config: Record<string, unknown>;
  harness_config_version: number;
  execution_budgets: Record<string, unknown>;
  usage_counters: Record<string, unknown>;
  total_steps: number;
  total_tokens: number;
  total_tool_calls: number;
  cancellation_requested: boolean;
  execution_lease_token: string | null;
  execution_lease_expires_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  error_info: Record<string, unknown> | null;
  verification_report?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface RunStepRecord {
  id: string;
  run_id: string;
  step_sequence: number;
  action_name: string;
  action_fingerprint: string;
  status: RunStepStatus;
  input_payload: Record<string, unknown>;
  output_payload: Record<string, unknown> | null;
  failure_info: Record<string, unknown> | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface RunEventRecord {
  id: string;
  run_id: string;
  event_sequence: number;
  event_type: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface CheckpointRecord {
  id: string;
  run_id: string;
  checkpoint_sequence: number;
  completed_step_index: number;
  execution_state: RunStatus;
  harness_config: Record<string, unknown>;
  task_state: Record<string, unknown>;
  created_at: string;
}

export const createRunInputSchema = z.object({
  agent_id: z.string().uuid(),
  user_request: z.string().trim().min(1, "User request is required."),
  harness_config: z.record(z.string(), z.unknown()).default({}),
  harness_config_version: z.number().int().min(1).default(1),
  execution_budgets: z.record(z.string(), z.unknown()).default({}),
});

export type CreateRunInput = z.input<typeof createRunInputSchema>;

export const createRunStepInputSchema = z.object({
  run_id: z.string().uuid(),
  step_sequence: z.number().int().min(1),
  action_name: z.string().trim().min(1),
  action_fingerprint: z.string().default(""),
  status: runStepStatusSchema.default("pending"),
  input_payload: z.record(z.string(), z.unknown()).default({}),
});

export type CreateRunStepInput = z.input<typeof createRunStepInputSchema>;

export const createRunEventInputSchema = z.object({
  run_id: z.string().uuid(),
  event_sequence: z.number().int().min(1),
  event_type: z.string().trim().min(1),
  message: z.string(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export type CreateRunEventInput = z.input<typeof createRunEventInputSchema>;

export const createCheckpointInputSchema = z.object({
  run_id: z.string().uuid(),
  checkpoint_sequence: z.number().int().min(1),
  completed_step_index: z.number().int().min(0),
  execution_state: runStatusSchema,
  harness_config: z.record(z.string(), z.unknown()).default({}),
  task_state: z.record(z.string(), z.unknown()).default({}),
});

export type CreateCheckpointInput = z.input<typeof createCheckpointInputSchema>;
