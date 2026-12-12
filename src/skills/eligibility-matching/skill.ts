import type { TrustedSkillDefinition } from "@/core/skills/registry";

export const ELIGIBILITY_MATCHING_SKILL: TrustedSkillDefinition = {
  id: "eligibility_matching",
  name: "Eligibility Matching",
  description:
    "Provide structured guidance for comparing student profile constraints against verified scholarship requirements without fabricating missing attributes.",
  recommendedTools: ["read_knowledge", "read_webpage"],
  applicableTasks: ["eligibility", "matching", "scholarship", "comparison"],
  instructions: [
    "Guidance only: always inspect the saved student profile via read_knowledge before evaluating eligibility.",
    "Compare education level, geography, academic score (matching scale only — never guess cross-scale conversions), stream, citizenship, and income threshold (matching currency only) from retrieved read_webpage sources.",
    "Classify missing optional fields (such as unreported household income) as unknown, producing 'potentially_eligible' rather than overclaiming 'eligible'.",
    "Distinguish 'eligible', 'potentially_eligible', 'not_eligible', and 'unknown', and quote verbatim supporting excerpts.",
  ].join(" "),
};
