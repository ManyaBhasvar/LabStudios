import { z } from "zod";
import type { TrustedSkillId } from "@/core/harness/configuration";
import { SUPPORTED_AUTONOMOUS_TOOLS } from "@/core/harness/schemas";

export const trustedSkillDefinitionSchema = z
  .object({
    id: z.enum(["web_research", "eligibility_matching", "spreadsheet_generation"]),
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().min(1).max(500),
    recommendedTools: z
      .array(z.enum(SUPPORTED_AUTONOMOUS_TOOLS))
      .min(1)
      .max(SUPPORTED_AUTONOMOUS_TOOLS.length),
    applicableTasks: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
    instructions: z.string().trim().min(1).max(1500),
  })
  .strict();

export interface TrustedSkillDefinition {
  id: TrustedSkillId;
  name: string;
  description: string;
  recommendedTools: Array<(typeof SUPPORTED_AUTONOMOUS_TOOLS)[number]>;
  applicableTasks: string[];
  instructions: string;
}

export class TrustedSkillRegistry {
  private readonly skills = new Map<TrustedSkillId, TrustedSkillDefinition>();

  register(skill: TrustedSkillDefinition): this {
    const validated = trustedSkillDefinitionSchema.parse(skill);
    if (this.skills.has(validated.id)) {
      throw new Error(`Duplicate trusted skill "${validated.id}".`);
    }
    this.skills.set(validated.id, validated);
    return this;
  }

  has(skillId: string): skillId is TrustedSkillId {
    return this.skills.has(skillId as TrustedSkillId);
  }

  get(skillId: TrustedSkillId): TrustedSkillDefinition {
    const found = this.skills.get(skillId);
    if (!found) {
      throw new Error(`Unknown trusted skill "${skillId}".`);
    }
    return found;
  }

  listAll(): TrustedSkillDefinition[] {
    return Array.from(this.skills.values());
  }

  listValidatedIds(skillIds: readonly string[]): TrustedSkillId[] {
    const result: TrustedSkillId[] = [];
    for (const id of skillIds) {
      if (!this.has(id)) {
        throw new Error(`Untrusted or unknown skill "${id}" rejected.`);
      }
      if (!result.includes(id)) {
        result.push(id);
      }
    }
    return result;
  }
}
