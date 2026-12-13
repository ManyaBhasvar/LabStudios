import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { evaluateCompletionWithVerification } from "@/core/verification/completion-verifier";
import {
  buildEvidenceLedger,
  detectContradictions,
  validateEnumeratedValue,
  validateRequiredFields,
  validateStructuredDate,
  validateStructuredNumber,
  validateStructuredUrl,
} from "@/core/verification/evidence-ledger";
import { verifyClaimsAgainstLedger } from "@/core/verification/claim-verifier";
import { verifySourcesFromLedger } from "@/core/verification/source-verifier";
import { VerificationEngine } from "@/core/verification/engine";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type { RunStepRecord } from "@/types/run";

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const RUN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER_RUN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const AGENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeDefinition(overrides: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    id: AGENT_ID,
    ownerId: OWNER_A,
    name: "Verification Test Agent",
    description: "Tests verification rigor.",
    instructions: "Retrieve sources and verify outputs.",
    knowledgeContext: {},
    modelConfig: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
    enabledTools: ["web_search", "read_webpage", "generate_spreadsheet", "generate_report"],
    enabledSkills: ["web_research"],
    outputFormat: { type: "spreadsheet" },
    successCriteria: ["Provide verified course list."],
    permissions: { allowDestructiveActions: false },
    resourceConfig: {
      maxSteps: 12,
      maxSearches: 6,
      maxWebpageReads: 6,
      maxToolExecutionMs: 120000,
      maxModelCalls: 15,
    },
    definitionVersion: 1,
    ...overrides,
  };
}

function makeTaskState(artifactIds: string[] = []): RunTaskState {
  return {
    analysis: null,
    plan: null,
    observations: [{ stepSequence: 1, actionName: "read_webpage", status: "completed", summary: "Extracted source." }],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    generatedArtifactIds: artifactIds,
    lastCompletionRejectionReason: null,
  };
}

function makeStep(actionName = "read_webpage", status: RunStepRecord["status"] = "completed"): RunStepRecord {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    run_id: RUN_ID,
    step_sequence: 1,
    action_name: actionName,
    action_fingerprint: "fp1",
    status,
    input_payload: {},
    output_payload: {},
    failure_info: null,
    started_at: now,
    completed_at: now,
    created_at: now,
  };
}

async function buildXlsxBytes(sheets: Array<{ name: string; rows: Array<Array<string | number>> }>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const r of s.rows) {
      ws.addRow(r);
    }
  }
  const ab = await wb.xlsx.writeBuffer();
  return new Uint8Array(ab);
}

describe("VerificationEngine, Evidence Ledger, Claims & Artifacts", () => {
  it("distinguishes retrieved sources from search snippets and rejects fabricated excerpts/URLs/cross-run evidence", () => {
    const snippetId = crypto.randomUUID();
    const pageId = crypto.randomUUID();
    const truncatedId = crypto.randomUUID();
    const crossRunId = crypto.randomUUID();

    const evidence: EvidenceRecord[] = [
      {
        id: snippetId,
        run_id: RUN_ID,
        step_id: null,
        source_url: "https://example.edu/fellowship",
        excerpt: "Fellowship provides tuition grant of $5000.",
        source_reference: { tool: "web_search", isDiscoveryOnly: true },
        verification_method: "search_extract",
        verification_status: "unverified",
        retrieved_at: new Date().toISOString(),
        metadata: { isDiscoveryOnly: true, truncated: false },
      },
      {
        id: pageId,
        run_id: RUN_ID,
        step_id: null,
        source_url: "https://example.edu/fellowship",
        excerpt: "Deadline: 2026-08-15.",
        source_reference: { tool: "read_webpage", isDiscoveryOnly: false },
        verification_method: "url_fetch",
        verification_status: "unverified",
        retrieved_at: new Date().toISOString(),
        metadata: {
          isDiscoveryOnly: false,
          truncated: false,
          fullContent: "Annual STEM Fellowship\n  Tuition Grant: 0 USD fee.\n  Application   Deadline: 2026-08-15.\n",
        },
      },
      {
        id: truncatedId,
        run_id: RUN_ID,
        step_id: null,
        source_url: "https://example.org/truncated-page",
        excerpt: "First 20000 chars only...",
        source_reference: { tool: "read_webpage", isDiscoveryOnly: false },
        verification_method: "url_fetch",
        verification_status: "unverified",
        retrieved_at: new Date().toISOString(),
        metadata: { isDiscoveryOnly: false, truncated: true, fullContent: "First 20000 chars only..." },
      },
      {
        id: crossRunId,
        run_id: OTHER_RUN_ID,
        step_id: null,
        source_url: "https://other-run.org/secret",
        excerpt: "Belongs to another run.",
        source_reference: { tool: "read_webpage", isDiscoveryOnly: false },
        verification_method: "url_fetch",
        verification_status: "verified",
        retrieved_at: new Date().toISOString(),
        metadata: {},
      },
    ];

    const ledger = buildEvidenceLedger(evidence, RUN_ID);
    // Cross-run evidence excluded from authorized ledger
    expect(ledger.some((e) => e.evidenceId === crossRunId)).toBe(false);

    const sourceResults = verifySourcesFromLedger(ledger, RUN_ID);
    const snippetSource = sourceResults.find((s) => s.evidenceId === snippetId)!;
    const pageSource = sourceResults.find((s) => s.evidenceId === pageId)!;
    const truncSource = sourceResults.find((s) => s.evidenceId === truncatedId)!;

    expect(snippetSource.status).toBe("unverified");
    expect(snippetSource.officialStatus).toBe("unknown"); // never blindly assume official from URL
    expect(pageSource.status).toBe("verified");
    expect(truncSource.status).toBe("partially_verified");

    const claimResults = verifyClaimsAgainstLedger({
      authorizedRunId: RUN_ID,
      ledger,
      claims: [
        {
          claimId: "c_valid",
          subject: "STEM Fellowship",
          claimType: "deadline",
          claimedValue: "2026-08-15",
          valueKind: "date",
          evidenceId: pageId,
          sourceUrl: "https://example.edu/fellowship",
          supportingExcerpt: "Application Deadline: 2026-08-15.",
        },
        {
          claimId: "c_fabricated_excerpt",
          subject: "STEM Fellowship",
          claimType: "stipend",
          claimedValue: "$99999 stipend",
          evidenceId: pageId,
          sourceUrl: "https://example.edu/fellowship",
          supportingExcerpt: "Awards $99,999 cash stipend monthly",
        },
        {
          claimId: "c_snippet_only",
          subject: "STEM Fellowship",
          claimType: "grant",
          claimedValue: 5000,
          valueKind: "number",
          evidenceId: snippetId,
          sourceUrl: "https://example.edu/fellowship",
          supportingExcerpt: "tuition grant of $5000",
        },
        {
          claimId: "c_cross_run",
          subject: "Foreign Claim",
          claimType: "note",
          claimedValue: "Other",
          evidenceId: crossRunId,
          sourceUrl: "https://other-run.org/secret",
        },
        {
          claimId: "c_fabricated_url",
          subject: "Fake URL Claim",
          claimType: "source",
          claimedValue: "Something",
          sourceUrl: "https://never-visited.example.com/fake",
          supportingExcerpt: "Quoted text",
        },
        {
          claimId: "c_truncated",
          subject: "Truncated Source",
          claimType: "eligibility",
          claimedValue: "Requires review",
          evidenceId: truncatedId,
          supportingExcerpt: "Unfetched tail section quote",
        },
      ],
    });

    expect(claimResults.find((c) => c.claimId === "c_valid")?.status).toBe("verified");
    expect(claimResults.find((c) => c.claimId === "c_fabricated_excerpt")?.status).toBe("unverified");
    expect(claimResults.find((c) => c.claimId === "c_snippet_only")?.status).toBe("unverified");
    expect(claimResults.find((c) => c.claimId === "c_cross_run")?.status).toBe("unverified");
    expect(claimResults.find((c) => c.claimId === "c_fabricated_url")?.status).toBe("unverified");
    expect(claimResults.find((c) => c.claimId === "c_truncated")?.status).toBe("requires_review");
  });

  it("handles structured date/number/url/enum/missing/zero values and detects contradictions", () => {
    expect(validateStructuredDate("2026-02-31").status).toBe("malformed");
    expect(validateStructuredDate("not-a-date").status).toBe("malformed");
    expect(validateStructuredDate("TBD").status).toBe("missing_unknown");
    expect(validateStructuredDate("2026-09-01").status).toBe("valid");

    // Explicit zero preserved vs null missing
    const zeroCheck = validateStructuredNumber(0, { unitOrCurrency: "USD" });
    expect(zeroCheck.status).toBe("valid");
    expect(zeroCheck.normalizedValue).toBe(0);
    expect(zeroCheck.unitOrCurrency).toBe("USD");
    expect(validateStructuredNumber(null).status).toBe("missing_unknown");

    expect(validateStructuredUrl("http://127.0.0.1/admin").status).toBe("malformed");
    expect(validateStructuredUrl("https://scholarships.gov.in/").status).toBe("valid");

    expect(validateEnumeratedValue("Open", ["open", "closed"]).status).toBe("valid");
    expect(validateEnumeratedValue("UnknownFlag", ["open", "closed"]).status).toBe("malformed");

    const req = validateRequiredFields({ amount: 0, title: "Grant", deadline: "" }, [
      "amount",
      "title",
      "deadline",
    ]);
    expect(req.valid).toBe(false);
    expect(req.missingKeys).toEqual(["deadline"]); // 0 was NOT falsely treated as missing!

    const conflicts = detectContradictions([
      { subject: "Grant A", claimType: "deadline", claimedValue: "2026-05-01" },
      { subject: "Grant A", claimType: "deadline", claimedValue: "2026-06-15" },
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].distinctValues).toHaveLength(2);
  });

  it("rejects missing artifacts, unsafe formula cells, invalid XLSX columns, and premature finish", async () => {
    const def = makeDefinition({ outputFormat: { type: "spreadsheet" } });
    const mockStorageEmpty = {
      async downloadArtifact() {
        throw new Error("Missing");
      },
    } as unknown as PrivateArtifactStorageService;

    const missingArtRes = await evaluateCompletionWithVerification({
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: def,
      taskState: makeTaskState(),
      steps: [makeStep()],
      evidence: [],
      artifacts: [],
      artifactStorage: mockStorageEmpty,
    });
    expect(missingArtRes.passed).toBe(false);
    expect(missingArtRes.outcome).toBe("continue");
    expect(missingArtRes.suggestedAdaptationHint).toContain("deliverable");

    // Unsafe unescaped formula cell in XLSX fails artifact verification
    const unsafeBytes = await buildXlsxBytes([
      {
        name: "Courses",
        rows: [
          ["Title", "Source URL"],
          ["=CMD|'/C calc'!A0", "https://example.org"],
        ],
      },
    ]);
    const badArtifact: ArtifactRecord = {
      id: crypto.randomUUID(),
      owner_id: OWNER_A,
      run_id: RUN_ID,
      file_name: "bad.xlsx",
      file_format: "xlsx",
      mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: `owners/${OWNER_A}/runs/${RUN_ID}/bad.xlsx`,
      file_size: unsafeBytes.byteLength,
      status: "ready",
      created_at: new Date().toISOString(),
    };
    const storageWithBad = {
      async downloadArtifact() {
        return { artifact: badArtifact, bytes: unsafeBytes };
      },
    } as unknown as PrivateArtifactStorageService;

    const badVerify = await evaluateCompletionWithVerification({
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: def,
      taskState: makeTaskState([badArtifact.id]),
      steps: [makeStep("generate_spreadsheet")],
      evidence: [],
      artifacts: [badArtifact],
      artifactStorage: storageWithBad,
      expectedSheetName: "Courses",
      requiredColumns: ["Title", "Source URL", "Deadline"],
      minDataRows: 1,
    });

    expect(badVerify.passed).toBe(false);
    expect(badVerify.report.artifacts[0].formulaInjectionSafe).toBe(false);
    expect(badVerify.report.issues.some((i) => i.message.includes("Deadline"))).toBe(true);
    expect(badVerify.report.counts.criteriaFailed).toBeGreaterThanOrEqual(1);
  });

  it("verifies valid workbook structure, counts criteria accurately, and produces structured VerificationReport", async () => {
    const validBytes = await buildXlsxBytes([
      {
        name: "Courses",
        rows: [
          ["Title", "Cost", "Source URL"],
          ["TypeScript Handbook", 0, "https://www.typescriptlang.org/docs/"],
        ],
      },
    ]);
    const art: ArtifactRecord = {
      id: crypto.randomUUID(),
      owner_id: OWNER_A,
      run_id: RUN_ID,
      file_name: "courses.xlsx",
      file_format: "xlsx",
      mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: `owners/${OWNER_A}/runs/${RUN_ID}/courses.xlsx`,
      file_size: validBytes.byteLength,
      status: "ready",
      created_at: new Date().toISOString(),
    };
    const evId = crypto.randomUUID();
    const evidence: EvidenceRecord[] = [
      {
        id: evId,
        run_id: RUN_ID,
        step_id: null,
        source_url: "https://www.typescriptlang.org/docs/",
        excerpt: "TypeScript Handbook is free open-source documentation.",
        source_reference: { tool: "read_webpage", isDiscoveryOnly: false },
        verification_method: "url_fetch",
        verification_status: "unverified",
        retrieved_at: new Date().toISOString(),
        metadata: {
          fullContent: "TypeScript Handbook is free open-source documentation.",
          truncated: false,
        },
      },
    ];

    const storage = {
      async downloadArtifact() {
        return { artifact: art, bytes: validBytes };
      },
    } as unknown as PrivateArtifactStorageService;

    const engine = new VerificationEngine();
    const { report, events } = await engine.verifyRunState({
      ownerId: OWNER_A,
      runId: RUN_ID,
      definition: makeDefinition({ outputFormat: { type: "spreadsheet" } }),
      taskState: makeTaskState([art.id]),
      steps: [makeStep("generate_spreadsheet")],
      evidence,
      artifacts: [art],
      artifactStorage: storage,
      expectedSheetName: "Courses",
      requiredColumns: ["Title", "Cost", "Source URL"],
      minDataRows: 1,
      claims: [
        {
          claimId: "cl_1",
          subject: "TypeScript Handbook",
          claimType: "cost",
          claimedValue: 0,
          valueKind: "number",
          unitOrCurrency: "USD",
          evidenceId: evId,
          sourceUrl: "https://www.typescriptlang.org/docs/",
          supportingExcerpt: "TypeScript Handbook is free open-source documentation.",
        },
      ],
    });

    expect(report.status).toBe("partially_verified");
    expect(report.counts.artifactsValidated).toBe(1);
    expect(report.counts.criteriaFailed).toBe(1);
    expect(report.criteria.find((c) => c.criterionId === "custom_criterion_1")?.required).toBe(true);
    expect(report.counts.unsupportedClaims).toBe(0);
    // Natural language custom criterion honestly marked unverified instead of faking proof
    expect(
      report.criteria.find((c) => c.verificationMethod === "natural_language")?.status
    ).toBe("unverified");
    expect(events.some((e) => e.event_type === "verification_failed")).toBe(true);
    expect(events.some((e) => e.event_type === "artifact_verified")).toBe(true);
  });
});
