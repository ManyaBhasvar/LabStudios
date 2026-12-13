import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { evaluateCompletionWithVerification } from "@/core/verification/completion-verifier";
import { buildAuthoritativeTerminalSummary, extractGenericObjectiveRequirements } from "@/core/verification/objective-verifier";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";

const owner = "11111111-1111-4111-8111-111111111111";
const run = "22222222-2222-4222-8222-222222222222";
const names = ["JavaScript Foundations", "JavaScript Essentials"];
const headers = ["Name", "Provider", "Cost", "Level", "Pacing", "Source URL"];
const rows = names.map((name, i) => [name, "Acme", "Free", "Beginner", "Self-paced", `https://acme.edu/course-${i}`]);
const objective = "Compare at least two distinct free beginner-friendly self-paced courses with supporting evidence and official course pages.";
const definition: AgentDefinition = {
  id: owner, ownerId: owner, name: "Research", description: "", instructions: "", knowledgeContext: {},
  modelConfig: { provider: "gemini" }, enabledTools: ["read_webpage", "generate_spreadsheet", "generate_report"],
  enabledSkills: [], outputFormat: { type: "spreadsheet" }, successCriteria: [],
  permissions: { allowDestructiveActions: false },
  resourceConfig: { maxSteps: 12, maxSearches: 4, maxWebpageReads: 4, maxModelCalls: 12, maxToolExecutionMs: 30000 }, definitionVersion: 1,
};

async function assess(options: { rows?: string[][]; evidenceNames?: string[]; evidenceText?: string[]; request?: string; criteria?: string[]; summary?: string; markdown?: boolean; text?: string; enabledTools?: string[] } = {}) {
  const records = options.rows ?? rows;
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Comparison"); sheet.addRow(headers); records.forEach((row) => sheet.addRow(row));
  const bytes = options.markdown ? new TextEncoder().encode(options.text ?? `# Comparison\n\n| ${headers.join(" | ")} |\n| ${headers.map(() => "---").join(" | ")} |\n${records.map((row) => `| ${row.join(" | ")} |`).join("\n")}`) : new Uint8Array(await book.xlsx.writeBuffer());
  const artifact: ArtifactRecord = { id: "33333333-3333-4333-8333-333333333333", run_id: run, owner_id: owner,
    file_name: options.markdown ? "comparison.md" : "comparison.xlsx", file_format: options.markdown ? "md" : "xlsx",
    mime_type: "application/octet-stream", storage_reference: "private", file_size: bytes.length, status: "ready", created_at: "2026-12-13T00:00:00Z" };
  const evidence: EvidenceRecord[] = (options.evidenceNames ?? names).map((name, i) => ({
    id: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`, run_id: run, step_id: null,
    source_url: `https://acme.edu/course-${i}`, excerpt: options.evidenceText?.[i] ?? `${name} is free, beginner friendly and self-paced.`,
    source_reference: { tool: "read_webpage" }, verification_method: "url_fetch", verification_status: "verified",
    retrieved_at: "2026-12-13T00:00:00Z", metadata: { fullContent: options.evidenceText?.[i] ?? `${name} is free, beginner friendly and self-paced.` },
  }));
  const taskState: RunTaskState = { analysis: null, plan: null, observations: [{ stepSequence: 1, actionName: "generate_spreadsheet", status: "completed", summary: "Stored artifact" }],
    generatedArtifactIds: [artifact.id], userInputs: [], pendingQuestion: null, pendingApproval: null, lastCompletionRejectionReason: null };
  return evaluateCompletionWithVerification({ ownerId: owner, runId: run,
    definition: { ...definition, successCriteria: options.criteria ?? [], outputFormat: { type: options.markdown ? "markdown" : "spreadsheet" }, enabledTools: options.enabledTools ?? definition.enabledTools },
    userRequest: options.request ?? objective, proposedSummary: options.summary, taskState, steps: [], evidence, artifacts: [artifact],
    artifactStorage: { downloadArtifact: async () => ({ artifact, bytes }) } as unknown as PrivateArtifactStorageService });
}

describe.each([false, true])("Round 2 actual artifact objective verification (markdown=%s)", (markdown) => {
  it("G01: one result cannot fulfill a two-result objective", async () => {
    const result = await assess({ rows: [rows[0]], markdown });
    expect(result.passed).toBe(false); expect(result.genericObjective?.verifiedEntityCount).toBe(1);
    expect(result.report.criteria.find((c) => c.criterionId === "objective_result_quantity")?.status).toBe("unverified");
    expect(buildAuthoritativeTerminalSummary({ terminalStatus: "partially_completed", objectiveEvaluation: result.genericObjective, blockingReasons: result.reasons })).toContain("below the 2 requested");
  });
  it("G02: two supported results complete", async () => {
    const result = await assess({ markdown }); expect(result.passed).toBe(true); expect(result.outcome).toBe("completed");
    expect(result.genericObjective?.verifiedEntityCount).toBe(2);
  });
  it("G03: duplicates count once", async () => {
    const result = await assess({ rows: [rows[0], rows[0]], markdown }); expect(result.passed).toBe(false); expect(result.genericObjective?.verifiedEntityCount).toBe(1);
  });
  it("G04: unsupported second entity is excluded", async () => {
    const result = await assess({ evidenceNames: [names[0]], markdown }); expect(result.passed).toBe(false); expect(result.genericObjective?.verifiedEntityCount).toBe(1);
  });
  it("G05: a paid course violates mandatory free access", async () => {
    const paid = [...rows[1]]; paid[2] = "Paid only";
    const result = await assess({ rows: [rows[0], paid], markdown }); expect(result.passed).toBe(false); expect(result.genericObjective?.verifiedEntityCount).toBe(1);
  });
  it("G06: missing mandatory values remain unresolved", async () => {
    const missing = [...rows[1]]; missing[3] = "Unknown";
    const result = await assess({ rows: [rows[0], missing], markdown }); expect(result.passed).toBe(false); expect(result.report.issues.some((i) => i.code === "OBJECTIVE_CONSTRAINT_VIOLATED")).toBe(true);
  });
  it("G07: non-quantitative report has no invented quantity", async () => {
    const result = await assess({ request: "Write a short research report.", markdown, criteria: ["Generate a downloadable report."] });
    expect(result.genericObjective?.requirements.minRequiredResults).toBeNull(); expect(result.passed).toBe(true);
  });
  it("G08: free preference allows paid alternatives", async () => {
    const paid = [...rows[1]]; paid[2] = "Paid only";
    const result = await assess({ request: "Compare two courses with supporting evidence. Prefer free courses.", rows: [rows[0], paid], markdown });
    expect(result.genericObjective?.requirements.mandatoryConstraints).toEqual([]); expect(result.passed).toBe(true);
  });
  it("G09: the same shared logic applies to databases", async () => {
    const databases = ["Alpha Database", "Beta Database"];
    const result = await assess({ request: "Compare two distinct databases with supporting evidence.", markdown,
      rows: rows.map((row, index) => [databases[index], ...row.slice(1)]), evidenceNames: databases,
      evidenceText: databases.map((name) => `${name} is an SQL database.`) });
    expect(result.passed).toBe(true); expect(result.genericObjective?.verifiedEntityCount).toBe(2);
  });
  it("G10: summary cannot claim two when only one is verified", async () => {
    const result = await assess({ rows: [rows[0]], summary: "Researched two courses successfully.", markdown });
    expect(result.passed).toBe(false);
    const summary = buildAuthoritativeTerminalSummary({ proposedSummary: "Researched two courses successfully.", terminalStatus: "partially_completed", objectiveEvaluation: result.genericObjective, blockingReasons: result.reasons });
    expect(summary).toContain("1 verified distinct"); expect(summary).not.toContain("Researched two");
  });
});

describe("Protected requirement parsing", () => {
  it.each([
    ["Find exactly two courses", 2, 2], ["Find at least two courses", 2, null],
    ["Find two to three courses", 2, 3], ["Find up to three courses", null, 3],
    ["Research Class 11, 90% marks, five hours per week, a four-hour course, JavaScript ES6", null, null],
  ])("%s", (userRequest, min, max) => {
    const req = extractGenericObjectiveRequirements({ userRequest: String(userRequest) });
    expect(req.minRequiredResults).toBe(min); expect(req.maxRequestedResults).toBe(max);
  });
  it("does not waive source requirements when reading is disabled", async () => {
    const result = await assess({ evidenceNames: [], enabledTools: ["generate_spreadsheet"] }); expect(result.passed).toBe(false);
  });
  it("preserves a standalone mandatory free-access requirement", async () => {
    const paid = [...rows[1]]; paid[2] = "Paid only";
    const result = await assess({ request: "Compare two courses. Free access required.", rows: [rows[0], paid] });
    expect(result.passed).toBe(false);
    expect(result.genericObjective?.requirements.mandatoryConstraints.map((constraint) => constraint.kind)).toContain("cost_free");
  });
  it("preserves unsupported mandatory configured criteria", async () => {
    const result = await assess({ criteria: ["Every course must be accredited by an independent regulator."] });
    expect(result.passed).toBe(false); expect(result.report.criteria.find((c) => c.criterionId === "custom_criterion_1")).toMatchObject({ required: true, status: "unverified" });
  });
  it("does not turn a mandatory clause into a preference because of its opening phrase", async () => {
    const result = await assess({ criteria: ["Prefer free courses, but every course must be accredited."] });
    expect(result.passed).toBe(false);
    expect(result.report.criteria.find((criterion) => criterion.criterionId === "custom_criterion_1")?.required).toBe(true);
  });
  it("treats URL and column labels as fields rather than extra research topics", async () => {
    const result = await assess({ request: "Compare two free beginner-friendly self-paced JavaScript courses with supporting evidence and official course URLs." });
    expect(result.passed).toBe(true);
    expect(result.genericObjective?.requirements.topicKeywords).toEqual(["JavaScript"]);
  });
  it("does not equate another course on the same provider host with evidence", async () => {
    const result = await assess({ evidenceNames: ["Unrelated JavaScript course", "Unrelated JavaScript course"] });
    expect(result.genericObjective?.verifiedEntityCount).toBe(0); expect(result.passed).toBe(false);
  });
  it("does not infer mandatory attributes from row text alone", async () => {
    const result = await assess({ evidenceText: names.map((name) => `${name} is a course with no verified suitability information.`) });
    expect(result.passed).toBe(false); expect(result.genericObjective?.verifiedEntityCount).toBe(0);
  });
});
