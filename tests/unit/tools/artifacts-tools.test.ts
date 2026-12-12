import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import {
  buildPrivateArtifactStoragePath,
  sanitizeArtifactFilename,
  sanitizeSpreadsheetCellValue,
} from "@/lib/artifacts/security";
import type { ArtifactStorageAdapter, StoreArtifactParams } from "@/lib/artifacts/storage";
import { ToolError } from "@/tools/errors";
import { ToolGateway } from "@/tools/gateway";
import { createDefaultToolRegistry } from "@/tools/index";
import { buildMarkdownReportBytes } from "@/tools/report-generator";
import { buildWorkbookBuffer } from "@/tools/spreadsheet-generator";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const RUN_A = "33333333-3333-4333-8333-333333333333";
const AGENT_A = "55555555-5555-4555-8555-555555555555";

function createInMemoryStorage(): {
  adapter: ArtifactStorageAdapter;
  storedBytes: Map<string, Uint8Array>;
} {
  const storedBytes = new Map<string, Uint8Array>();
  const adapter: ArtifactStorageAdapter = {
    async saveArtifact(params: StoreArtifactParams) {
      const ref = buildPrivateArtifactStoragePath(
        params.ownerId,
        params.runId,
        params.invocationId,
        params.filename
      );
      storedBytes.set(ref, params.bytes);
      return {
        id: "77777777-7777-4777-8777-777777777777",
        owner_id: params.ownerId,
        run_id: params.runId,
        file_name: params.filename,
        file_format: params.fileFormat,
        mime_type: params.mimeType,
        storage_reference: ref,
        file_size: params.bytes.byteLength,
        status: "ready",
        created_at: new Date().toISOString(),
      };
    },
    async getArtifactMetadata() {
      return null;
    },
    async downloadArtifact() {
      throw new Error("Not used in unit test");
    },
  };
  return { adapter, storedBytes };
}

describe("artifact generators and security", () => {
  it("sanitizes filenames against path traversal and enforces extensions", () => {
    expect(
      sanitizeArtifactFilename("../../etc/passwd", ".xlsx", "workbook")
    ).toBe("passwd.xlsx");
    expect(
      sanitizeArtifactFilename("..\\..\\secret\\report.exe", ".md", "report")
    ).toBe("report.exe.md");
    expect(
      sanitizeArtifactFilename("results 2026!.xlsx", ".xlsx", "workbook")
    ).toBe("results-2026.xlsx");
  });

  it("escapes spreadsheet formula injection prefixes including whitespace/control-char bypasses", () => {
    expect(sanitizeSpreadsheetCellValue("=CMD|'/C calc'!A0")).toBe(
      "'=CMD|'/C calc'!A0"
    );
    expect(sanitizeSpreadsheetCellValue("+1+1")).toBe("'+1+1");
    expect(sanitizeSpreadsheetCellValue("-2+3")).toBe("'-2+3");
    expect(sanitizeSpreadsheetCellValue("@SUM(A1:A5)")).toBe("'@SUM(A1:A5)");
    expect(sanitizeSpreadsheetCellValue("  =HYPERLINK(\"http://evil\")")).toBe(
      "'  =HYPERLINK(\"http://evil\")"
    );
    expect(sanitizeSpreadsheetCellValue("\t=1+1")).toBe("' =1+1");
    expect(sanitizeSpreadsheetCellValue("Normal text")).toBe("Normal text");
    expect(sanitizeSpreadsheetCellValue(42)).toBe(42);
    expect(sanitizeSpreadsheetCellValue(true)).toBe(true);
    expect(sanitizeSpreadsheetCellValue(null)).toBeNull();
  });

  it("builds multi-sheet XLSX workbooks in memory and reopens them cleanly with ExcelJS", async () => {
    const built = await buildWorkbookBuffer({
      filename: "../scholarships-export.xlsx",
      sheets: [
        {
          name: "Results",
          columns: ["Name", "Amount", "Verified", "Notes"],
          rows: [
            ["Merit Award", 5000, true, "=1+1"],
            ["Community Grant", 2500, false, null],
          ],
        },
        {
          name: "Sources",
          columns: ["URL", "Status"],
          rows: [["https://example.org", "checked"]],
        },
      ],
    });

    expect(built.filename).toBe("scholarships-export.xlsx");
    expect(built.sheetCount).toBe(2);
    expect(built.totalRows).toBe(3);

    const reopened = new ExcelJS.Workbook();
    await reopened.xlsx.load(
      built.buffer as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]
    );

    expect(reopened.worksheets.map((w) => w.name)).toEqual([
      "Results",
      "Sources",
    ]);
    const resultsSheet = reopened.getWorksheet("Results");
    expect(resultsSheet?.views?.[0]).toMatchObject({
      state: "frozen",
      ySplit: 1,
    });
    expect(resultsSheet?.autoFilter).toBeDefined();
    expect(resultsSheet?.getRow(1).values).toEqual([
      undefined,
      "Name",
      "Amount",
      "Verified",
      "Notes",
    ]);
    expect(resultsSheet?.getRow(2).values).toEqual([
      undefined,
      "Merit Award",
      5000,
      true,
      "'=1+1",
    ]);
    expect(resultsSheet?.getRow(3).values).toEqual([
      undefined,
      "Community Grant",
      2500,
      false,
    ]);
  });

  it("generates UTF-8 Markdown reports and saves artifacts via gateway", async () => {
    const builtMd = buildMarkdownReportBytes({
      filename: "../summary-report.md",
      title: "Research Findings",
      summary: "Concise overview",
      sections: [
        {
          heading: "Key Programs",
          content: "Details verified from public sources.",
          sourceUrls: ["https://example.org/program"],
        },
      ],
    });

    const text = builtMd.bytes.toString("utf8");
    expect(builtMd.filename).toBe("summary-report.md");
    expect(text).toContain("# Research Findings");
    expect(text).toContain("https://example.org/program");

    const { adapter, storedBytes } = createInMemoryStorage();
    const gateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        spreadsheetGenerator: { storageFactory: () => adapter },
        reportGenerator: { storageFactory: () => adapter },
      }),
    });

    const mdRes = await gateway.execute<{
      artifactId: string;
      filename: string;
      storageReference: string;
    }>(
      "generate_report",
      {
        filename: "output.md",
        title: "Test Report",
        sections: [{ heading: "Section 1", content: "Body content" }],
      },
      {
        ownerId: OWNER_A,
        runId: RUN_A,
        agentConfig: {
          agentId: AGENT_A,
          enabledTools: ["generate_report"],
        },
        currentStage: "synthesis",
        invocationId: "inv-md-1",
      }
    );

    expect(mdRes.status).toBe("success");
    expect(mdRes.data?.storageReference).toBe(
      `owners/${OWNER_A}/runs/${RUN_A}/inv-md-1-output.md`
    );
    expect(storedBytes.has(mdRes.data!.storageReference)).toBe(true);
  });

  it("propagates artifact storage failures safely without faking success", async () => {
    const failingStorage: ArtifactStorageAdapter = {
      saveArtifact: vi.fn(async () => {
        throw new ToolError({
          code: "ARTIFACT_STORAGE_ERROR",
          message: "Failed to upload generated artifact to private storage.",
          retryable: false,
          toolId: "generate_spreadsheet",
          invocationId: "inv-fail-1",
        });
      }),
      getArtifactMetadata: vi.fn(),
      downloadArtifact: vi.fn(),
    };

    const gateway = new ToolGateway({
      registry: createDefaultToolRegistry({
        spreadsheetGenerator: { storageFactory: () => failingStorage },
      }),
    });

    const res = await gateway.execute(
      "generate_spreadsheet",
      {
        filename: "fail.xlsx",
        sheets: [{ name: "Sheet1", columns: ["Col"], rows: [["Val"]] }],
      },
      {
        ownerId: OWNER_A,
        runId: RUN_A,
        agentConfig: {
          agentId: AGENT_A,
          enabledTools: ["generate_spreadsheet"],
        },
        currentStage: "synthesis",
        invocationId: "inv-fail-1",
      }
    );

    expect(res.status).toBe("permanent_failure");
    expect(res.error?.code).toBe("ARTIFACT_STORAGE_ERROR");
  });
});
