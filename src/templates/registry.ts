import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BudgetLimits } from "@/core/harness/types";
import { createAgentForOwner } from "@/lib/database/agents";
import type { StudentProfileInput } from "@/templates/scholarship-discovery/profile-schema";
import {
  type AgentTemplateDefinition,
  SCHOLARSHIP_DISCOVERY_TEMPLATE,
  SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
} from "@/templates/scholarship-discovery/template";
import type { AgentRecord } from "@/types/agent";

const TEMPLATE_REGISTRY = new Map<string, AgentTemplateDefinition>([
  [SCHOLARSHIP_DISCOVERY_TEMPLATE_ID, SCHOLARSHIP_DISCOVERY_TEMPLATE],
]);

export function getAgentTemplate(templateId: string): AgentTemplateDefinition {
  const template = TEMPLATE_REGISTRY.get(templateId);
  if (!template) {
    throw new Error(`Unknown agent template identifier "${templateId}".`);
  }
  return template;
}

export function listAgentTemplates(): AgentTemplateDefinition[] {
  return Array.from(TEMPLATE_REGISTRY.values());
}

export function hasAgentTemplate(templateId: string): boolean {
  return TEMPLATE_REGISTRY.has(templateId);
}

/**
 * Instantiates a trusted template as an isolated, owner-specific AgentRecord.
 * Never creates a shared global mutable agent record across visitors.
 */
export async function instantiateTemplateForOwner(
  client: SupabaseClient,
  ownerId: string,
  options: {
    templateId: string;
    studentProfile?: StudentProfileInput;
    modelId?: string;
    name?: string;
    budgetLimits?: Partial<BudgetLimits>;
  }
): Promise<AgentRecord> {
  const template = getAgentTemplate(options.templateId);
  const input = template.buildCreateAgentInput({
    studentProfile: options.studentProfile,
    modelId: options.modelId,
    name: options.name,
    budgetLimits: options.budgetLimits,
  });

  return createAgentForOwner(client, ownerId, input);
}
