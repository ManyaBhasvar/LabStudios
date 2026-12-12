import type { ToolRiskLevel } from "@/tools/types";

const TRUSTED_TOOL_RISK_MAP: Readonly<Record<string, ToolRiskLevel>> = {
  web_search: "read",
  read_webpage: "read",
  read_knowledge: "read",
  generate_spreadsheet: "write",
  generate_report: "write",
  delete_artifact: "destructive",
};

/**
 * Classifies registered tools using immutable trusted platform risk levels.
 * Unknown tools fail closed as "destructive" so they can never execute unvetted.
 */
export function classifyToolRisk(
  toolId: string,
  registeredFallbackRisk?: ToolRiskLevel
): ToolRiskLevel {
  if (toolId in TRUSTED_TOOL_RISK_MAP) {
    return TRUSTED_TOOL_RISK_MAP[toolId];
  }
  return registeredFallbackRisk ?? "destructive";
}

export function isDestructiveTool(toolId: string): boolean {
  return classifyToolRisk(toolId) === "destructive";
}

export function getTrustedToolRiskMap(): Readonly<Record<string, ToolRiskLevel>> {
  return TRUSTED_TOOL_RISK_MAP;
}
