import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { AIProviderError } from "@/providers/errors";
import { classifyExecutionFailure } from "@/core/recovery/classifier";
import { selectRecoveryStrategy } from "@/core/recovery/strategies";
import {
  COMPACT_SYNTHESIS_MAX_OUTPUT_TOKENS,
  decideTruncationRecovery,
  isOutputTruncationError,
} from "@/core/recovery/output-truncation";
import {
  buildCompactSynthesisRequest,
  buildRecoveredScholarshipWorkbook,
  compactCandidatesToExtractedRecords,
  computeRecoveryWorkbookInvocationId,
  summarizeRecoverableEvidence,
} from "@/core/scholarship/recovery-workbook";
import { SCHOLARSHIP_WORKBOOK_SHEETS } from "@/core/scholarship/schemas";
import { enforceAuthoritativeGenericSpreadsheet } from "@/core/verification/generic-spreadsheet-authority";
import { SCHOLARSHIP_OBJECTIVE_CRITERION_LABEL } from "@/core/verification/completion-verifier";
import { normalizeClauseText } from "@/core/verification/objective-verifier";
import type { EvidenceRecord } from "@/types/evidence";
import type { GenerateSpreadsheetInput } from "@/tools/schemas";
import { SYNTHETIC_GUJARAT_CLASS11_PROFILE } from "../../fixtures/scholarships/cases";

const RUN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = "2026-06-15T10:00:00.000Z";

function truncationError(): AIProviderError {
  return new AIProviderError({
    code: "OUTPUT_TRUNCATED",
    message: "Gemini response was truncated at the maximum output token limit.",
    retryable: false,
    provider: "gemini",
    requestId: "req-truncated",
  });
}

function evidenceRow(params: {
  url: string;
  text: string;
  tool?: "read_webpage" | "web_search";
}): EvidenceRecord {
  const tool = params.tool ?? "read_webpage";
  const discovery = tool === "web_search";
  return {
    id: crypto.randomUUID(),
    run_id: RUN_ID,
    step_id: null,
    source_url: params.url,
    excerpt: params.text.slice(0, 400),
    source_reference: { tool, isDiscoveryOnly: discovery },
    verification_method: discovery ? "search_extract" : "url_fetch",
    verification_status: discovery ? "unverified" : "verified",
    retrieved_at: NOW,
    metadata: {
      toolId: tool,
      isDiscoveryOnly: discovery,
      fullContent: params.text,
    },
  };
}

const SCHOLARSHIP_EVIDENCE = evidenceRow({
  url: "https://scholarships.gov.in/gujarat-higher-secondary-merit",
  text: [
    "Gujarat State Higher Secondary Science Merit Scholarship 2026",
    "Department of Higher Education, Government of Gujarat",
    "Applications are open for Class 11 and Class 12 Science stream students domiciled in Gujarat, India.",
    "Eligibility: Minimum 80% aggregate marks in previous qualifying examination.",
    "Last date to apply: 2026-10-31.",
  ].join("\n"),
});

describe("R4 CP18 — output truncation classification", () => {
  it("O01 classifies output-token exhaustion distinctly and never as retryable JSON repair", () => {
    const error = truncationError();
    expect(isOutputTruncationError(error)).toBe(true);

    const classified = classifyExecutionFailure(error);
    expect(classified.category).toBe("OUTPUT_TRUNCATED");
    expect(classified.retryable).toBe(false);
    expect(classifyExecutionFailure(new Error("Unexpected token } in JSON")).category).toBe(
      "UNKNOWN_FAILURE"
    );
  });

  it("O01 truncated responses are not executed: category maps to a bounded compact request, not a retry loop", () => {
    const decision = selectRecoveryStrategy({
      category: "OUTPUT_TRUNCATED",
      hasRemainingBudget: true,
      hasUsefulCommittedWork: true,
      priorRecoveryAttempts: 0,
      maxRecoveryAttempts: 5,
    });
    expect(decision.strategy).toBe("compact_completion_request");
    expect(decision.category).toBe("OUTPUT_TRUNCATED");
  });

  it("O02 permits exactly one compact corrective request inside the budget", () => {
    const first = decideTruncationRecovery({
      attemptsUsed: 0,
      hasUsableEvidence: true,
      hasRemainingModelBudget: true,
      artifactGenerationAuthorized: true,
    });
    expect(first.allowed).toBe(true);

    const compactRequest = buildCompactSynthesisRequest({
      userRequest: "Find one verified open scholarship for a Class 11 Science student.",
      evidence: [SCHOLARSHIP_EVIDENCE],
      runId: RUN_ID,
    });
    expect(compactRequest.input).toContain("Applications are open");
    expect(compactRequest.input.length).toBeLessThan(4000);
    expect(compactRequest.systemInstruction).toContain("never emit worksheet rows");
    expect(COMPACT_SYNTHESIS_MAX_OUTPUT_TOKENS).toBeLessThanOrEqual(900);
  });

  it("O03 repeated truncation does not create an uncontrolled retry loop", () => {
    const second = decideTruncationRecovery({
      attemptsUsed: 1,
      hasUsableEvidence: true,
      hasRemainingModelBudget: true,
      artifactGenerationAuthorized: true,
    });
    expect(second.allowed).toBe(false);
    expect(second.reason).toContain("no further retry loop");

    const exhausted = selectRecoveryStrategy({
      category: "OUTPUT_TRUNCATED",
      hasRemainingBudget: false,
      hasUsefulCommittedWork: true,
      priorRecoveryAttempts: 1,
      maxRecoveryAttempts: 5,
    });
    expect(exhausted.shouldContinue).toBe(false);
    expect(exhausted.strategy).toBe("return_partial_result");
    expect(exhausted.targetTerminalStatus).toBe("partially_completed");
  });

  it("O06 respects exhausted model budget", () => {
    const gate = decideTruncationRecovery({
      attemptsUsed: 0,
      hasUsableEvidence: true,
      hasRemainingModelBudget: false,
      artifactGenerationAuthorized: true,
    });
    expect(gate.allowed).toBe(false);
    expect(gate.reason).toContain("No model-call capacity");
  });

  it("O08 fallback cannot bypass authorized tool restrictions", () => {
    const gate = decideTruncationRecovery({
      attemptsUsed: 0,
      hasUsableEvidence: true,
      hasRemainingModelBudget: true,
      artifactGenerationAuthorized: false,
    });
    expect(gate.allowed).toBe(false);
    expect(gate.reason).toContain("not authorized");
  });

  it("O07 keeps a stable invocation identity so recovery never duplicates an artifact", () => {
    expect(computeRecoveryWorkbookInvocationId(RUN_ID)).toBe(
      `${RUN_ID}-recovery-workbook`
    );
  });
});

describe("R4 CP19 — deterministic fallback deliverable", () => {
  it("O04 builds a three-sheet workbook from validated compact findings", () => {
    const synthesis = {
      outcome: "candidates" as const,
      candidates: [
        {
          name: "Gujarat State Higher Secondary Science Merit Scholarship",
          provider: "Government of Gujarat",
          sourceUrl: "https://scholarships.gov.in/gujarat-higher-secondary-merit",
          officialUrl: null,
          awardBenefit: "Not established by retrieved evidence",
          supportingExcerpt:
            "Applications are open for Class 11 and Class 12 Science stream students domiciled in Gujarat, India.",
          unresolved: ["Award amount not established"],
        },
      ],
      summary: "One tentative lead recovered from truncated synthesis.",
    };

    const records = compactCandidatesToExtractedRecords(synthesis);
    expect(records).toHaveLength(1);
    expect(records[0].deadlineIsoDate).toBeNull();
    expect(records[0].applicationStatusHint).toBe("unknown");

    const built = buildRecoveredScholarshipWorkbook({
      evidence: [SCHOLARSHIP_EVIDENCE],
      runId: RUN_ID,
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      synthesis,
    });

    expect(built.input.sheets.map((sheet) => sheet.name)).toEqual([
      ...SCHOLARSHIP_WORKBOOK_SHEETS,
    ]);
    expect(built.input.sheets[0].rows.length).toBeGreaterThan(0);
    expect(built.recordCount).toBe(1);
  });

  it("O05 never fabricates candidates when no trustworthy identity exists", () => {
    const built = buildRecoveredScholarshipWorkbook({
      evidence: [SCHOLARSHIP_EVIDENCE],
      runId: RUN_ID,
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      synthesis: { outcome: "insufficient_evidence", candidates: [], summary: "" },
    });

    expect(built.findingCount).toBe(0);
    expect(built.recordCount).toBe(0);
    const shortlist = built.input.sheets[0];
    const firstRow = (shortlist.rows[0] as unknown[]).map((cell) => String(cell ?? ""));
    expect(firstRow[0]).toContain("No qualifying scholarships verified");
    expect(firstRow.join(" ")).not.toMatch(/Gujarat State Higher Secondary Science Merit Scholarship/);
  });

  it("W07 unknown scholarship eligibility stays unknown in every worksheet", () => {
    const built = buildRecoveredScholarshipWorkbook({
      evidence: [SCHOLARSHIP_EVIDENCE],
      runId: RUN_ID,
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      synthesis: null,
    });
    const eligibilityRow = built.input.sheets[1].rows[0] as unknown[];
    const cells = eligibilityRow.map((cell) => String(cell ?? "").toLowerCase());
    expect(cells.some((cell) => cell.includes("unknown"))).toBe(true);
    expect(cells.some((cell) => cell.startsWith("satisfied"))).toBe(false);
    expect(cells.some((cell) => cell === "eligible")).toBe(false);
  });

  it("requires retrieved evidence before a fallback deliverable is allowed", () => {
    const discoveryOnly = evidenceRow({
      url: "https://example.org/list",
      text: "Search snippet mentioning a scholarship programme.",
      tool: "web_search",
    });
    expect(summarizeRecoverableEvidence([discoveryOnly], RUN_ID).usable).toBe(false);
    expect(summarizeRecoverableEvidence([SCHOLARSHIP_EVIDENCE], RUN_ID).usable).toBe(true);
  });
});

describe("R4 CP20 — authoritative workbook verification labels", () => {
  const ledgerEvidence = [
    evidenceRow({
      url: "https://example.edu/courses/javascript",
      text: "The JavaScript Course is self-paced and free for beginners.",
    }),
  ];

  function workbook(rows: unknown[][]): GenerateSpreadsheetInput {
    return {
      filename: "courses.xlsx",
      sheets: [
        {
          name: "Courses Summary",
          columns: [
            "Course Name",
            "Official URL",
            "Beginner Suitability",
            "Evidence Notes",
          ],
          rows: rows as GenerateSpreadsheetInput["sheets"][number]["rows"],
        },
      ],
    };
  }

  it("W01 removes unsupported positive verification labels", () => {
    const sanitized = enforceAuthoritativeGenericSpreadsheet({
      input: workbook([
        [
          "Unfetched Course",
          "https://example.edu/unfetched",
          "Beginner-friendly",
          "Verified via official source information.",
        ],
      ]),
      evidence: ledgerEvidence,
      runId: RUN_ID,
    });
    const cell = String((sanitized.sheets[0].rows[0] as unknown[])[3]);
    expect(cell).not.toMatch(/^Verified/);
    expect(cell).toMatch(/^Unverified/);
  });

  it("W03 keeps claim-level verification partial instead of fully verified", () => {
    const sanitized = enforceAuthoritativeGenericSpreadsheet({
      input: workbook([
        [
          "The JavaScript Course",
          "https://example.edu/courses/javascript",
          "Beginner-friendly",
          "Verified via official source.",
        ],
      ]),
      evidence: ledgerEvidence,
      runId: RUN_ID,
    });
    const cell = String((sanitized.sheets[0].rows[0] as unknown[])[3]);
    expect(cell).toMatch(/^Partially Verified/);
    expect(cell).toContain("attribute-level support is not established");
  });

  it("W04 a homepage URL without retrieved evidence leaves attributes unverified", () => {
    const sanitized = enforceAuthoritativeGenericSpreadsheet({
      input: workbook([
        [
          "Some Course",
          "https://example.edu",
          "Beginner-friendly",
          "Verified via official homepage.",
        ],
      ]),
      evidence: ledgerEvidence,
      runId: RUN_ID,
    });
    expect(String((sanitized.sheets[0].rows[0] as unknown[])[3])).toMatch(/^Unverified/);
  });

  it("W05 a model-proposed false Verified label cannot survive", () => {
    const sanitized = enforceAuthoritativeGenericSpreadsheet({
      input: workbook([
        ["Unknown Provider Course", "https://unknown.example/course", "yes", "Verified"],
      ]),
      evidence: ledgerEvidence,
      runId: RUN_ID,
    });
    const cell = String((sanitized.sheets[0].rows[0] as unknown[])[3]);
    expect(cell.startsWith("Verified")).toBe(false);
  });

  it("W08 leaves non-verification columns and unrelated sheets untouched", () => {
    const input = workbook([["The JavaScript Course", "https://example.edu/courses/javascript", "Beginner-friendly", "notes"]]);
    const sanitized = enforceAuthoritativeGenericSpreadsheet({
      input,
      evidence: ledgerEvidence,
      runId: RUN_ID,
    });
    expect((sanitized.sheets[0].rows[0] as unknown[])[1]).toBe(
      "https://example.edu/courses/javascript"
    );
    expect((sanitized.sheets[0].rows[0] as unknown[])[2]).toBe("Beginner-friendly");
  });
});

describe("R4 CP21 — verification wording", () => {
  it("failed scholarship criterion uses a neutral label", () => {
    expect(SCHOLARSHIP_OBJECTIVE_CRITERION_LABEL).not.toMatch(/satisfied/i);
    expect(SCHOLARSHIP_OBJECTIVE_CRITERION_LABEL).toMatch(/Scholarship objective quantities/);
  });

  it("collapse duplicated clause separators in parsed requirements", () => {
    expect(normalizeClauseText("free,,")).toBe("free");
    expect(normalizeClauseText("beginner-friendly,")).toBe("beginner-friendly");
    expect(normalizeClauseText("free,, beginner-friendly,")).toBe(
      "free, beginner-friendly"
    );
  });
});
