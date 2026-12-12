import "server-only";
import { sanitizeArtifactFilename } from "@/lib/artifacts/security";
import {
  PrivateArtifactStorageService,
  type ArtifactStorageAdapter,
} from "@/lib/artifacts/storage";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ToolError } from "@/tools/errors";
import {
  type GenerateReportInput,
  type GenerateReportOutput,
  MAX_REPORT_BYTES,
  generateReportInputSchema,
  generateReportOutputSchema,
} from "@/tools/schemas";
import type { AgentTool } from "@/tools/types";

const MARKDOWN_MIME_TYPE = "text/markdown" as const;

export interface ReportGeneratorToolOptions {
  storageFactory?: () => ArtifactStorageAdapter;
}

export function buildMarkdownReportBytes(input: GenerateReportInput): {
  bytes: Buffer;
  filename: string;
  sectionCount: number;
} {
  const parsed = generateReportInputSchema.parse(input);
  const safeFilename = sanitizeArtifactFilename(
    parsed.filename,
    ".md",
    "report"
  );

  const lines: string[] = [
    `# ${parsed.title.replace(/\r?\n/g, " ")}`,
    "",
    "> Generated output report. Narrative sections are synthesized content; verify claims against listed source references.",
    "",
  ];

  if (parsed.summary) {
    lines.push("## Summary", "", parsed.summary, "");
  }

  for (const section of parsed.sections) {
    lines.push(`## ${section.heading.replace(/\r?\n/g, " ")}`, "", section.content, "");
    if (section.sourceUrls && section.sourceUrls.length > 0) {
      lines.push("### Referenced Sources", "");
      for (const url of section.sourceUrls) {
        lines.push(`- ${url}`);
      }
      lines.push("");
    }
  }

  const markdown = lines.join("\n").trimEnd() + "\n";
  const bytes = Buffer.from(markdown, "utf8");

  if (bytes.byteLength > MAX_REPORT_BYTES) {
    throw new ToolError({
      code: "INVALID_TOOL_INPUT",
      message: "Generated Markdown report exceeds maximum allowed size (200 KiB).",
      retryable: false,
      toolId: "generate_report",
      invocationId: "report-size-check",
    });
  }

  return {
    bytes,
    filename: safeFilename,
    sectionCount: parsed.sections.length,
  };
}

export function createReportGeneratorTool(
  options: ReportGeneratorToolOptions = {}
): AgentTool<GenerateReportInput, GenerateReportOutput> {
  return {
    id: "generate_report",
    name: "Markdown Report Generator",
    description:
      "Generate a UTF-8 Markdown report preserving source references and persist it in private artifact storage.",
    inputSchema: generateReportInputSchema,
    outputSchema: generateReportOutputSchema,
    riskLevel: "write",
    requiresApproval: false,
    async execute(input, context) {
      const built = buildMarkdownReportBytes(input);
      const storage =
        options.storageFactory?.() ??
        new PrivateArtifactStorageService(createServerSupabaseClient());

      const artifact = await storage.saveArtifact({
        ownerId: context.ownerId,
        runId: context.runId,
        invocationId: context.idempotencyKey ?? context.invocationId,
        filename: built.filename,
        fileFormat: "md",
        mimeType: MARKDOWN_MIME_TYPE,
        bytes: built.bytes,
      });

      return {
        data: {
          artifactId: artifact.id,
          filename: artifact.file_name,
          mimeType: MARKDOWN_MIME_TYPE,
          fileSize: artifact.file_size,
          storageReference: artifact.storage_reference,
          sectionCount: built.sectionCount,
          status: "ready",
        },
        metadata: {
          artifactId: artifact.id,
          sectionCount: built.sectionCount,
        },
      };
    },
  };
}
