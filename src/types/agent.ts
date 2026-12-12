import { z } from "zod";

export const agentRecordSchema = z.object({
  id: z.string().uuid(),
  owner_id: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  description: z.string(),
  instructions: z.string(),
  knowledge_context: z.record(z.string(), z.unknown()),
  model_config: z.record(z.string(), z.unknown()),
  enabled_tools: z.array(z.unknown()),
  enabled_skills: z.array(z.unknown()),
  output_format: z.record(z.string(), z.unknown()),
  success_criteria: z.array(z.unknown()),
  permissions: z.record(z.string(), z.unknown()),
  resource_config: z.record(z.string(), z.unknown()),
  template_id: z.string().nullable(),
  definition_version: z.number().int().min(1),
  created_at: z.string(),
  updated_at: z.string(),
});

export type AgentRecord = z.infer<typeof agentRecordSchema>;

export const createAgentInputSchema = z.object({
  name: z.string().trim().min(1, "Agent name is required.").max(200),
  description: z.string().default(""),
  instructions: z.string().default(""),
  knowledge_context: z.record(z.string(), z.unknown()).default({}),
  model_config: z.record(z.string(), z.unknown()).default({}),
  enabled_tools: z.array(z.unknown()).default([]),
  enabled_skills: z.array(z.unknown()).default([]),
  output_format: z.record(z.string(), z.unknown()).default({}),
  success_criteria: z.array(z.unknown()).default([]),
  permissions: z.record(z.string(), z.unknown()).default({}),
  resource_config: z.record(z.string(), z.unknown()).default({}),
  template_id: z.string().nullable().default(null),
  definition_version: z.number().int().min(1).default(1),
});

export type CreateAgentInput = z.input<typeof createAgentInputSchema>;

export const updateAgentInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().optional(),
    instructions: z.string().optional(),
    knowledge_context: z.record(z.string(), z.unknown()).optional(),
    model_config: z.record(z.string(), z.unknown()).optional(),
    enabled_tools: z.array(z.unknown()).optional(),
    enabled_skills: z.array(z.unknown()).optional(),
    output_format: z.record(z.string(), z.unknown()).optional(),
    success_criteria: z.array(z.unknown()).optional(),
    permissions: z.record(z.string(), z.unknown()).optional(),
    resource_config: z.record(z.string(), z.unknown()).optional(),
    definition_version: z.number().int().min(1).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one agent field must be provided for update.",
  });

export type UpdateAgentInput = z.input<typeof updateAgentInputSchema>;
