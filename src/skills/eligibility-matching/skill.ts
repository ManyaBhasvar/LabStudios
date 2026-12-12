import type { TrustedSkillDefinition } from "@/core/skills/registry";

export const ELIGIBILITY_MATCHING_SKILL: TrustedSkillDefinition = {
  id: "eligibility_matching",
  name: "Eligibility Matching",
  description:
    "Provide structured guidance for comparing user profile constraints against discovered requirements without assuming missing facts.",
  recommendedTools: ["read_knowledge", "read_webpage"],
  applicableTasks: ["eligibility", "matching", "scholarship", "comparison"],
  instructions: [
    "Guidance only: inspect saved user profile fields via read_knowledge before evaluating fit.",
    "Compare explicit criteria from extracted sources against known profile attributes and explicitly flag missing information rather than guessing.",
  ].join(" "),
};
