import type { TrustedSkillDefinition } from "@/core/skills/registry";

export const WEB_RESEARCH_SKILL: TrustedSkillDefinition = {
  id: "web_research",
  name: "Web Research",
  description:
    "Perform structured live source discovery followed by direct webpage extraction and URL provenance tracking.",
  recommendedTools: ["web_search", "read_webpage"],
  applicableTasks: ["research", "discovery", "comparison", "verification"],
  instructions: [
    "Treat web_search snippets as discovery leads only, never final verified evidence.",
    "Use read_webpage on high-signal candidate URLs before citing specific rules, dates, costs, or criteria.",
    "Preserve exact source URLs and note if extracted content was truncated.",
  ].join(" "),
};
