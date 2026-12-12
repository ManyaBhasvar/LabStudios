import { TrustedSkillRegistry } from "@/core/skills/registry";
import { ELIGIBILITY_MATCHING_SKILL } from "@/skills/eligibility-matching/skill";
import { SPREADSHEET_GENERATION_SKILL } from "@/skills/spreadsheet-generation/skill";
import { WEB_RESEARCH_SKILL } from "@/skills/web-research/skill";

let cachedRegistry: TrustedSkillRegistry | null = null;

export function createTrustedSkillRegistry(): TrustedSkillRegistry {
  return new TrustedSkillRegistry()
    .register(WEB_RESEARCH_SKILL)
    .register(ELIGIBILITY_MATCHING_SKILL)
    .register(SPREADSHEET_GENERATION_SKILL);
}

export function getTrustedSkillRegistry(): TrustedSkillRegistry {
  if (!cachedRegistry) {
    cachedRegistry = createTrustedSkillRegistry();
  }
  return cachedRegistry;
}
