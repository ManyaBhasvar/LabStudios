import type { TrustedSkillDefinition } from "@/core/skills/registry";

export const SPREADSHEET_GENERATION_SKILL: TrustedSkillDefinition = {
  id: "spreadsheet_generation",
  name: "Spreadsheet Generation",
  description:
    "Organize verified findings into structured tabular worksheets with clean headers, 2D cell arrays, and source URL columns.",
  recommendedTools: ["generate_spreadsheet"],
  applicableTasks: ["spreadsheet", "comparison", "tabular_export", "deliverable"],
  instructions: [
    "Structure worksheets with clear column headers and 2D row arrays matching column lengths exactly.",
    "Include verifiable source URLs and note uncertain or incomplete items honestly rather than filling gaps.",
  ].join(" "),
};
