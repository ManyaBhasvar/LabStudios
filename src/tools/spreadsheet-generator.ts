import "server-only";
import ExcelJS from "exceljs";
import {
  sanitizeArtifactFilename,
  sanitizeSpreadsheetCellValue,
} from "@/lib/artifacts/security";
import {
  PrivateArtifactStorageService,
  type ArtifactStorageAdapter,
} from "@/lib/artifacts/storage";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ToolError } from "@/tools/errors";
import {
  type GenerateSpreadsheetInput,
  type GenerateSpreadsheetOutput,
  MAX_SPREADSHEET_BYTES,
  generateSpreadsheetInputSchema,
  generateSpreadsheetOutputSchema,
} from "@/tools/schemas";
import type { AgentTool } from "@/tools/types";

const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" as const;

export interface SpreadsheetGeneratorToolOptions {
  storageFactory?: () => ArtifactStorageAdapter;
}

export async function buildWorkbookBuffer(
  input: GenerateSpreadsheetInput
): Promise<{
  buffer: Buffer;
  filename: string;
  sheetCount: number;
  totalRows: number;
}> {
  const parsed = generateSpreadsheetInputSchema.parse(input);
  const safeFilename = sanitizeArtifactFilename(
    parsed.filename,
    ".xlsx",
    "workbook"
  );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Dynamic AI Agent Studio";
  workbook.created = new Date();

  let totalRows = 0;

  for (const sheetSpec of parsed.sheets) {
    const worksheet = workbook.addWorksheet(sheetSpec.name, {
      views: [{ state: "frozen", ySplit: 1 }],
    });

    const sanitizedHeaders = sheetSpec.columns.map((col) =>
      String(sanitizeSpreadsheetCellValue(col) ?? "")
    );

    const headerRow = worksheet.addRow(sanitizedHeaders);
    headerRow.font = { bold: true, color: { argb: "FFF8FAFC" } };
    headerRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E293B" },
    };
    headerRow.alignment = { vertical: "middle", horizontal: "left" };

    const colWidths = sanitizedHeaders.map((h) => Math.max(12, h.length + 4));

    for (const rawRow of sheetSpec.rows) {
      const sanitizedRow = rawRow.map((cell, colIndex) => {
        const safeVal = sanitizeSpreadsheetCellValue(cell);
        const textLen = safeVal === null ? 4 : String(safeVal).length;
        if (textLen + 4 > colWidths[colIndex]) {
          colWidths[colIndex] = Math.min(48, textLen + 4);
        }
        return safeVal;
      });
      worksheet.addRow(sanitizedRow);
      totalRows += 1;
    }

    worksheet.columns.forEach((column, idx) => {
      column.width = colWidths[idx] ?? 16;
    });

    worksheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: {
        row: Math.max(1, sheetSpec.rows.length + 1),
        column: sheetSpec.columns.length,
      },
    };
  }

  const rawBuffer = await workbook.xlsx.writeBuffer();
  const buffer = Buffer.from(rawBuffer);

  if (buffer.byteLength > MAX_SPREADSHEET_BYTES) {
    throw new ToolError({
      code: "INVALID_TOOL_INPUT",
      message: "Generated workbook exceeds maximum allowed size (5 MiB).",
      retryable: false,
      toolId: "generate_spreadsheet",
      invocationId: "workbook-size-check",
    });
  }

  return {
    buffer,
    filename: safeFilename,
    sheetCount: parsed.sheets.length,
    totalRows,
  };
}

export function createSpreadsheetGeneratorTool(
  options: SpreadsheetGeneratorToolOptions = {}
): AgentTool<GenerateSpreadsheetInput, GenerateSpreadsheetOutput> {
  return {
    id: "generate_spreadsheet",
    name: "Excel Spreadsheet Generator",
    description:
      'Generate a multi-sheet XLSX workbook in memory with formula-injection protection and persist it in private artifact storage. Expected arguments shape: {"filename":"report.xlsx","sheets":[{"name":"Sheet1","columns":["ColA","ColB"],"rows":[["valA","valB"]]}]}. Each element of "rows" MUST be a JSON array of cell values matching columns.length (never a string or object).',
    inputSchema: generateSpreadsheetInputSchema,
    outputSchema: generateSpreadsheetOutputSchema,
    riskLevel: "write",
    requiresApproval: false,
    async execute(input, context) {
      const built = await buildWorkbookBuffer(input);
      const storage =
        options.storageFactory?.() ??
        new PrivateArtifactStorageService(createServerSupabaseClient());

      const artifact = await storage.saveArtifact({
        ownerId: context.ownerId,
        runId: context.runId,
        invocationId: context.idempotencyKey ?? context.invocationId,
        filename: built.filename,
        fileFormat: "xlsx",
        mimeType: XLSX_MIME_TYPE,
        bytes: built.buffer,
      });

      return {
        data: {
          artifactId: artifact.id,
          filename: artifact.file_name,
          mimeType: XLSX_MIME_TYPE,
          fileSize: artifact.file_size,
          storageReference: artifact.storage_reference,
          sheetCount: built.sheetCount,
          totalRows: built.totalRows,
          status: "ready",
        },
        metadata: {
          artifactId: artifact.id,
          sheetCount: built.sheetCount,
          totalRows: built.totalRows,
        },
      };
    },
  };
}
