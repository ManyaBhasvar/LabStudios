import type {
  HarnessExecutionStage,
  TrustedSkillId,
} from "@/core/harness/configuration";
import type { AgentDefinition } from "@/core/harness/types";
import { getTrustedSkillRegistry } from "@/core/skills/loader";
import type { TrustedSkillDefinition } from "@/core/skills/registry";

export interface SkillSelectionInput {
  definition: AgentDefinition;
  userRequest: string;
  executionStage: HarnessExecutionStage;
  activeTools: readonly string[];
}

const ELIGIBILITY_KEYWORDS =
  /\b(eligib|criteria|qualif|scholarship|grant|fellowship|requirement|applicant|candidate|match)\b/i;

const RESEARCH_KEYWORDS =
  /\b(search|research|find|discover|compare|source|verify|check|website|course|scholarship)\b/i;

export function selectActiveSkills(
  input: SkillSelectionInput
): TrustedSkillId[] {
  const { definition, userRequest, executionStage, activeTools } = input;
  const registry = getTrustedSkillRegistry();

  // If the agent definition explicitly specifies enabledSkills, reject anything outside it.
  let permittedIds: Set<TrustedSkillId> | null = null;
  if (definition.enabledSkills.length > 0) {
    const validated = registry.listValidatedIds(definition.enabledSkills);
    permittedIds = new Set(validated);
  }

  const activeToolSet = new Set(activeTools);
  const enabledToolSet = new Set(definition.enabledTools);
  const combinedTaskText = `${definition.name} ${definition.description} ${userRequest}`;
  const selected: TrustedSkillId[] = [];

  const canActivate = (id: TrustedSkillId): boolean =>
    permittedIds === null || permittedIds.has(id);

  const hasResearchTool =
    activeToolSet.has("web_search") || activeToolSet.has("read_webpage");

  // 1. Web Research skill: active during discovery/extraction or research stages when research tools are active
  if (
    canActivate("web_research") &&
    hasResearchTool &&
    (executionStage === "discover" ||
      executionStage === "extract" ||
      RESEARCH_KEYWORDS.test(combinedTaskText))
  ) {
    selected.push("web_research");
  }

  // 2. Eligibility Matching skill: active only when task involves matching/eligibility/criteria
  if (
    canActivate("eligibility_matching") &&
    ELIGIBILITY_KEYWORDS.test(combinedTaskText) &&
    (enabledToolSet.has("read_knowledge") ||
      enabledToolSet.has("read_webpage") ||
      permittedIds?.has("eligibility_matching"))
  ) {
    selected.push("eligibility_matching");
  }

  // 3. Spreadsheet Generation skill: active when synthesizing/verifying spreadsheet deliverable
  if (
    canActivate("spreadsheet_generation") &&
    definition.outputFormat.type === "spreadsheet" &&
    (activeToolSet.has("generate_spreadsheet") ||
      executionStage === "synthesize" ||
      executionStage === "verify")
  ) {
    selected.push("spreadsheet_generation");
  }

  return selected;
}

export function formatActiveSkillsForContext(
  skillIds: readonly TrustedSkillId[]
): Array<Pick<TrustedSkillDefinition, "id" | "name" | "description" | "instructions">> {
  const registry = getTrustedSkillRegistry();
  return skillIds.map((id) => {
    const skill = registry.get(id);
    return {
      id: skill.id,
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
    };
  });
}
