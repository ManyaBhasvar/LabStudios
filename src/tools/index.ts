import "server-only";
import { createDeleteArtifactTool, type DeleteArtifactToolOptions } from "@/tools/delete-artifact";
import { ToolGateway, type ToolGatewayOptions } from "@/tools/gateway";
import { createKnowledgeReaderTool, type KnowledgeReaderToolOptions } from "@/tools/knowledge-reader";
import { ToolRegistry } from "@/tools/registry";
import { createReportGeneratorTool, type ReportGeneratorToolOptions } from "@/tools/report-generator";
import { createSpreadsheetGeneratorTool, type SpreadsheetGeneratorToolOptions } from "@/tools/spreadsheet-generator";
import { createWebSearchTool, type WebSearchToolOptions } from "@/tools/web-search";
import { createWebpageReaderTool, type WebpageReaderToolOptions } from "@/tools/webpage-reader";

export interface DefaultToolSuiteOptions {
  webSearch?: WebSearchToolOptions;
  webpageReader?: WebpageReaderToolOptions;
  knowledgeReader?: KnowledgeReaderToolOptions;
  spreadsheetGenerator?: SpreadsheetGeneratorToolOptions;
  reportGenerator?: ReportGeneratorToolOptions;
  deleteArtifact?: DeleteArtifactToolOptions;
  gateway?: Omit<ToolGatewayOptions, "registry">;
}

export function createDefaultToolRegistry(
  options: DefaultToolSuiteOptions = {}
): ToolRegistry {
  return new ToolRegistry()
    .register(createWebSearchTool(options.webSearch))
    .register(createWebpageReaderTool(options.webpageReader))
    .register(createKnowledgeReaderTool(options.knowledgeReader))
    .register(createSpreadsheetGeneratorTool(options.spreadsheetGenerator))
    .register(createReportGeneratorTool(options.reportGenerator))
    .register(createDeleteArtifactTool(options.deleteArtifact));
}

export function createDefaultToolGateway(
  options: DefaultToolSuiteOptions = {}
): ToolGateway {
  const registry = createDefaultToolRegistry(options);
  return new ToolGateway({
    registry,
    ...options.gateway,
  });
}
