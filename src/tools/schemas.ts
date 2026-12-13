import net from "node:net";
import { z } from "zod";
import { extractedScholarshipSchema } from "@/core/scholarship/schemas";

export const MAX_SEARCH_RESULTS = 10;
export const MAX_EXTRACTED_CONTENT_CHARS = 20_000;
export const MAX_SPREADSHEET_SHEETS = 10;
export const MAX_SPREADSHEET_COLUMNS = 30;
export const MAX_SPREADSHEET_ROWS = 500;
export const MAX_SPREADSHEET_CELL_CHARS = 2_000;
export const MAX_SPREADSHEET_BYTES = 5 * 1024 * 1024;
export const MAX_REPORT_SECTIONS = 20;
export const MAX_REPORT_BYTES = 200 * 1024;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpAddress(hostname: string): boolean {
  const unwrapped = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const ipVersion = net.isIP(unwrapped);
  if (ipVersion === 4) {
    return isPrivateIpv4(unwrapped);
  }
  if (ipVersion === 6) {
    if (unwrapped === "::1" || unwrapped === "::") {
      return true;
    }
    if (unwrapped.startsWith("::ffff:")) {
      const mapped = unwrapped.slice(7);
      if (net.isIP(mapped) === 4) {
        return isPrivateIpv4(mapped);
      }
      return true;
    }
    if (/^(fc|fd|fe8|fe9|fea|feb)/i.test(unwrapped)) {
      return true;
    }
  }
  return false;
}

export function validatePublicHttpUrl(rawUrl: string): {
  ok: true;
  normalizedUrl: string;
} | {
  ok: false;
  reason: string;
} {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    return { ok: false, reason: "URL must be between 1 and 2048 characters." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "URL is malformed." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http and https URLs are permitted." };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, reason: "Embedded URL credentials are not allowed." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isPrivateIpAddress(host)
  ) {
    return {
      ok: false,
      reason: "Localhost and private-network destinations are not permitted.",
    };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

export const publicHttpUrlSchema = z
  .string()
  .trim()
  .superRefine((val, ctx) => {
    const check = validatePublicHttpUrl(val);
    if (!check.ok) {
      ctx.addIssue({
        code: "custom",
        message: check.reason,
      });
    }
  })
  .transform((val) => new URL(val.trim()).toString());

// 1. web_search
export const webSearchInputSchema = z
  .object({
    query: z.string().trim().min(2).max(400),
    maxResults: z.number().int().min(1).max(MAX_SEARCH_RESULTS).default(5),
  })
  .strict();

export const webSearchResultItemSchema = z
  .object({
    title: z.string(),
    url: publicHttpUrlSchema,
    snippet: z.string(),
    score: z.number().min(0).max(1).nullable(),
  })
  .strict();

export const webSearchOutputSchema = z
  .object({
    query: z.string(),
    results: z.array(webSearchResultItemSchema),
    retrievedAt: z.string().datetime(),
    isDiscoveryOnly: z.literal(true),
  })
  .strict();

export type WebSearchInput = z.input<typeof webSearchInputSchema>;
export type WebSearchOutput = z.infer<typeof webSearchOutputSchema>;

// 2. read_webpage
export const readWebpageInputSchema = z
  .object({
    url: publicHttpUrlSchema,
  })
  .strict();

export const readWebpageOutputSchema = z
  .object({
    requestedUrl: z.string().url(),
    sourceUrl: publicHttpUrlSchema,
    content: z.string().max(MAX_EXTRACTED_CONTENT_CHARS),
    contentLength: z.number().int().min(1),
    truncated: z.boolean(),
    retrievedAt: z.string().datetime(),
    status: z.literal("success"),
    untrustedExternalData: z.literal(true),
  })
  .strict();

export type ReadWebpageInput = z.input<typeof readWebpageInputSchema>;
export type ReadWebpageOutput = z.infer<typeof readWebpageOutputSchema>;

// 3. read_knowledge
export const readKnowledgeInputSchema = z
  .object({
    agentId: z.string().uuid().optional(),
    section: z
      .enum(["all", "instructions", "knowledge_context"])
      .default("all"),
  })
  .strict();

export const readKnowledgeOutputSchema = z
  .object({
    agentId: z.string().uuid(),
    source: z.enum(["run_snapshot", "agent_record"]),
    hasKnowledge: z.boolean(),
    instructions: z.string().nullable(),
    knowledgeContext: z.record(z.string(), z.unknown()).nullable(),
    truncated: z.boolean(),
  })
  .strict();

export type ReadKnowledgeInput = z.input<typeof readKnowledgeInputSchema>;
export type ReadKnowledgeOutput = z.infer<typeof readKnowledgeOutputSchema>;

// 4. generate_spreadsheet
export const spreadsheetCellSchema = z.union([
  z.string().max(MAX_SPREADSHEET_CELL_CHARS),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

const WORKSHEET_NAME_REGEX = /^[^\\/?*\[\]:]{1,31}$/;

export const spreadsheetWorksheetSchema = z
  .object({
    name: z
      .string()
      .trim()
      .regex(
        WORKSHEET_NAME_REGEX,
        "Worksheet name must be 1-31 chars and omit \\ / ? * [ ] :"
      ),
    columns: z
      .array(z.string().trim().min(1).max(120))
      .min(1)
      .max(MAX_SPREADSHEET_COLUMNS),
    rows: z
      .array(z.array(spreadsheetCellSchema).max(MAX_SPREADSHEET_COLUMNS))
      .max(MAX_SPREADSHEET_ROWS),
  })
  .strict()
  .superRefine((sheet, ctx) => {
    for (let i = 0; i < sheet.rows.length; i += 1) {
      if (sheet.rows[i].length !== sheet.columns.length) {
        ctx.addIssue({
          code: "custom",
          path: ["rows", i],
          message: `Row ${i + 1} length (${sheet.rows[i].length}) must match column count (${sheet.columns.length}).`,
        });
      }
    }
  });

export const genericSpreadsheetInputSchema = z
  .object({
    filename: z.string().trim().min(1).max(120).default("workbook.xlsx"),
    sheets: z
      .array(spreadsheetWorksheetSchema)
      .min(1)
      .max(MAX_SPREADSHEET_SHEETS),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < data.sheets.length; i += 1) {
      const normalized = data.sheets[i].name.toLowerCase();
      if (seen.has(normalized)) {
        ctx.addIssue({
          code: "custom",
          path: ["sheets", i, "name"],
          message: `Duplicate worksheet name "${data.sheets[i].name}".`,
        });
      }
      seen.add(normalized);
    }
  });

/** Omit scholarship-only parameters when formatting spreadsheet tool hints for custom non-scholarship agents. */
export function sanitizeToolParametersForAgent(
  toolId: string,
  parameters: Record<string, unknown>,
  templateId: string | null | undefined
): Record<string, unknown> {
  if (
    toolId !== "generate_spreadsheet" ||
    templateId === "scholarship-discovery"
  ) {
    return parameters;
  }
  const props = parameters.properties;
  if (
    typeof props !== "object" ||
    props === null ||
    !("scholarshipRecords" in props)
  ) {
    return parameters;
  }
  return {
    ...parameters,
    properties: Object.fromEntries(
      Object.entries(props as Record<string, unknown>).filter(
        ([k]) => k !== "scholarshipRecords"
      )
    ),
  };
}

export const generateSpreadsheetInputSchema = z
  .object({
    filename: z.string().trim().min(1).max(120).default("workbook.xlsx"),
    scholarshipRecords: z.array(extractedScholarshipSchema).max(5).optional(),
    sheets: z
      .array(spreadsheetWorksheetSchema)
      .min(1)
      .max(MAX_SPREADSHEET_SHEETS),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < data.sheets.length; i += 1) {
      const normalized = data.sheets[i].name.toLowerCase();
      if (seen.has(normalized)) {
        ctx.addIssue({
          code: "custom",
          path: ["sheets", i, "name"],
          message: `Duplicate worksheet name "${data.sheets[i].name}".`,
        });
      }
      seen.add(normalized);
    }
  });

export const generateSpreadsheetOutputSchema = z
  .object({
    artifactId: z.string().uuid(),
    filename: z.string(),
    mimeType: z.literal(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ),
    fileSize: z.number().int().positive(),
    storageReference: z.string().min(1),
    sheetCount: z.number().int().min(1),
    totalRows: z.number().int().min(0),
    status: z.literal("ready"),
  })
  .strict();

export type GenerateSpreadsheetInput = z.input<
  typeof generateSpreadsheetInputSchema
>;
export type GenerateSpreadsheetOutput = z.infer<
  typeof generateSpreadsheetOutputSchema
>;

// 5. generate_report
export const reportSectionSchema = z
  .object({
    heading: z.string().trim().min(1).max(200),
    content: z.string().trim().min(1).max(20_000),
    sourceUrls: z.array(publicHttpUrlSchema).max(20).optional(),
  })
  .strict();

export const generateReportInputSchema = z
  .object({
    filename: z.string().trim().min(1).max(120).default("report.md"),
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().max(5_000).optional(),
    sections: z.array(reportSectionSchema).min(1).max(MAX_REPORT_SECTIONS),
  })
  .strict();

export const generateReportOutputSchema = z
  .object({
    artifactId: z.string().uuid(),
    filename: z.string(),
    mimeType: z.literal("text/markdown"),
    fileSize: z.number().int().positive(),
    storageReference: z.string().min(1),
    sectionCount: z.number().int().min(1),
    status: z.literal("ready"),
  })
  .strict();

export type GenerateReportInput = z.input<typeof generateReportInputSchema>;
export type GenerateReportOutput = z.infer<typeof generateReportOutputSchema>;

// 6. delete_artifact
export const deleteArtifactInputSchema = z
  .object({
    artifactId: z.string().uuid(),
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

export const deleteArtifactOutputSchema = z
  .object({
    artifactId: z.string().uuid(),
    deleted: z.boolean(),
    protectedAction: z.literal("delete_artifact"),
  })
  .strict();

export type DeleteArtifactInput = z.input<typeof deleteArtifactInputSchema>;
export type DeleteArtifactOutput = z.infer<typeof deleteArtifactOutputSchema>;
