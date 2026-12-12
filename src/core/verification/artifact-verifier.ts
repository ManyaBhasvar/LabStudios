import ExcelJS from "exceljs";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { MAX_REPORT_BYTES, MAX_SPREADSHEET_BYTES } from "@/tools/schemas";
import type { ArtifactRecord } from "@/types/artifact";
import type { ArtifactVerificationResult } from "@/core/verification/schemas";

const FORMULA_INJECTION_CELL_RE = /^[=+\-@]/;

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (typeof val === "object" && "text" in (val as Record<string, unknown>)) {
    return String((val as { text?: unknown }).text ?? "");
  }
  return String(val);
}

export async function verifyGeneratedArtifact(params: {
  artifact: ArtifactRecord;
  ownerId: string;
  runId: string;
  expectedFormat: "spreadsheet" | "markdown";
  artifactStorage: PrivateArtifactStorageService;
  requiredSheetName?: string;
  requiredColumns?: readonly string[];
  minDataRows?: number;
}): Promise<ArtifactVerificationResult> {
  const {
    artifact,
    ownerId,
    runId,
    artifactStorage,
    requiredSheetName,
    requiredColumns = [],
    minDataRows = 1,
  } = params;

  const issues: string[] = [];
  const ownershipVerified = artifact.owner_id === ownerId && artifact.run_id === runId;
  if (!ownershipVerified) {
    issues.push("Artifact fails owner or run association verification.");
    return {
      artifactId: artifact.id,
      filename: artifact.file_name,
      fileFormat: artifact.file_format,
      status: "unverified",
      ownershipVerified: false,
      storageAvailable: false,
      structuralValid: false,
      formulaInjectionSafe: false,
      sheetNames: [],
      columnsFound: [],
      rowCount: null,
      issues,
    };
  }

  if (artifact.status !== "ready" || artifact.file_size <= 0) {
    issues.push(`Artifact status is "${artifact.status}" with file_size=${artifact.file_size}.`);
    return {
      artifactId: artifact.id,
      filename: artifact.file_name,
      fileFormat: artifact.file_format,
      status: "unverified",
      ownershipVerified: true,
      storageAvailable: false,
      structuralValid: false,
      formulaInjectionSafe: true,
      sheetNames: [],
      columnsFound: [],
      rowCount: null,
      issues,
    };
  }

  let bytes: Uint8Array;
  try {
    const dl = await artifactStorage.downloadArtifact(ownerId, artifact.id);
    bytes = dl.bytes;
  } catch (err) {
    issues.push(
      `Private storage download failed: ${err instanceof Error ? err.message : "unknown error"}.`
    );
    return {
      artifactId: artifact.id,
      filename: artifact.file_name,
      fileFormat: artifact.file_format,
      status: "unverified",
      ownershipVerified: true,
      storageAvailable: false,
      structuralValid: false,
      formulaInjectionSafe: true,
      sheetNames: [],
      columnsFound: [],
      rowCount: null,
      issues,
    };
  }

  if (artifact.file_format === "xlsx") {
    if (bytes.byteLength > MAX_SPREADSHEET_BYTES) {
      issues.push(`XLSX size (${bytes.byteLength} bytes) exceeds cap.`);
    }

    try {
      const wb = new ExcelJS.Workbook();
      const ab = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      await wb.xlsx.load(ab);

      const sheetNames = wb.worksheets.map((ws) => ws.name);
      if (sheetNames.length === 0) {
        issues.push("Spreadsheet contains zero worksheets.");
      }
      if (requiredSheetName && !sheetNames.includes(requiredSheetName)) {
        issues.push(`Required worksheet "${requiredSheetName}" is missing.`);
      }

      const targetSheet = requiredSheetName
        ? wb.getWorksheet(requiredSheetName) ?? wb.worksheets[0]
        : wb.worksheets[0];

      const columnsFound: string[] = [];
      let totalDataRows = 0;
      let formulaInjectionSafe = true;

      if (targetSheet) {
        const headerRow = targetSheet.getRow(1);
        headerRow.eachCell((cell) => {
          const text = cellValueToString(cell.value).trim();
          if (text.length > 0) {
            columnsFound.push(text);
          }
        });

        for (const reqCol of requiredColumns) {
          const matched = columnsFound.some(
            (c) => c.toLowerCase() === reqCol.trim().toLowerCase()
          );
          if (!matched) {
            issues.push(`Required spreadsheet column "${reqCol}" is missing.`);
          }
        }

        totalDataRows = Math.max(0, targetSheet.rowCount - 1);
        if (totalDataRows < minDataRows) {
          issues.push(
            `Spreadsheet has ${totalDataRows} data row(s); expected at least ${minDataRows}.`
          );
        }

        for (const ws of wb.worksheets) {
          ws.eachRow((row) => {
            row.eachCell((cell) => {
              if (
                cell.value &&
                typeof cell.value === "object" &&
                "formula" in (cell.value as unknown as Record<string, unknown>)
              ) {
                formulaInjectionSafe = false;
                issues.push(
                  `Unsafe live spreadsheet formula detected in worksheet "${ws.name}".`
                );
              }
              if (typeof cell.value === "string") {
                const trimmed = cell.value.trimStart();
                if (FORMULA_INJECTION_CELL_RE.test(trimmed)) {
                  formulaInjectionSafe = false;
                  issues.push(
                    `Unescaped formula-like cell value detected in worksheet "${ws.name}".`
                  );
                }
              }
            });
          });
        }
      }

      const structuralValid = issues.length === 0;
      return {
        artifactId: artifact.id,
        filename: artifact.file_name,
        fileFormat: artifact.file_format,
        status: structuralValid ? "verified" : "unverified",
        ownershipVerified: true,
        storageAvailable: true,
        structuralValid,
        formulaInjectionSafe,
        sheetNames,
        columnsFound,
        rowCount: totalDataRows,
        issues,
      };
    } catch (err) {
      issues.push(
        `Invalid or unreadable XLSX binary: ${err instanceof Error ? err.message : "parse error"}.`
      );
      return {
        artifactId: artifact.id,
        filename: artifact.file_name,
        fileFormat: artifact.file_format,
        status: "unverified",
        ownershipVerified: true,
        storageAvailable: true,
        structuralValid: false,
        formulaInjectionSafe: false,
        sheetNames: [],
        columnsFound: [],
        rowCount: null,
        issues,
      };
    }
  }

  // Markdown artifact verification
  if (bytes.byteLength > MAX_REPORT_BYTES) {
    issues.push(`Markdown report exceeds size limit (${bytes.byteLength} bytes).`);
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (text.trim().length < 15) {
    issues.push("Markdown report content is too short or empty.");
  }

  const structuralValid = issues.length === 0;
  return {
    artifactId: artifact.id,
    filename: artifact.file_name,
    fileFormat: artifact.file_format,
    status: structuralValid ? "verified" : "unverified",
    ownershipVerified: true,
    storageAvailable: true,
    structuralValid,
    formulaInjectionSafe: true,
    sheetNames: [],
    columnsFound: [],
    rowCount: text.split(/\r?\n/).length,
    issues,
  };
}
