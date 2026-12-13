import { describe, expect, it } from "vitest";
import { agentPlanSchema, MAX_OBJECTIVE_CHARS, taskAnalysisSchema } from "@/core/harness/schemas";
import { createRunSubmissionSchema } from "@/lib/runs/schemas";
import { extractGenericObjectiveRequirements } from "@/core/verification/objective-verifier";
import { evaluateCompletionWithVerification } from "@/core/verification/completion-verifier";
import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import {
  evaluateScholarshipWorkbookProposal,
  normalizeScholarshipSpreadsheetArguments,
} from "@/core/scholarship/workbook-builder";
import { generateSpreadsheetInputSchema } from "@/tools/schemas";

const owner = "11111111-1111-4111-8111-111111111111";
const run = "22222222-2222-4222-8222-222222222222";

function longObjective(chars: number): string {
  const base = "Research currently open scholarship opportunities for a Class 11 student in Gujarat. ";
  let value = "";
  while (value.length < chars) value += base;
  return value.slice(0, chars).trimEnd().padEnd(chars, "x");
}

describe("R3-01 objective length contract", () => {
  it.each([499, 500, 501, 740, 3999, 4000])(
    "accepts a %i-character objective at the run boundary and in plans",
    (size) => {
      const objective = longObjective(size);
      expect(objective.length).toBe(size);
      expect(
        createRunSubmissionSchema.safeParse({
          agentId: owner,
          objective,
        }).success
      ).toBe(true);
      expect(agentPlanSchema.parse({ objective, steps: [{ id: "step-1", title: "Plan", expectedTools: [] }] }).objective.length).toBe(size);
      expect(
        taskAnalysisSchema.parse({
          objective,
          requiredOutcome: objective,
          relevantContextSummary: "Summary",
          missingInformation: [],
          applicableTools: [],
          expectedDeliverable: "spreadsheet",
          derivedSuccessCriteria: [],
        }).objective.length
      ).toBe(size);
    }
  );

  it("rejects a 4001-character objective before execution", () => {
    const objective = longObjective(MAX_OBJECTIVE_CHARS + 1);
    const result = createRunSubmissionSchema.safeParse({ agentId: owner, objective });
    expect(result.success).toBe(false);
    expect(
      agentPlanSchema.safeParse({ objective, steps: [{ id: "s", title: "t", expectedTools: [] }] }).success
    ).toBe(false);
  });

  it("uses the same character counting semantics for client and server input", () => {
    // JavaScript string length counts UTF-16 code units. The composer and the
    // run schema must agree for accented and astral characters.
    const unicode = "Scholarships for Class 11 students in Gujarāt — apply 🎓 ".repeat(80);
    const parsed = createRunSubmissionSchema.safeParse({ agentId: owner, objective: unicode });
    expect(parsed.success).toBe(unicode.trim().length <= MAX_OBJECTIVE_CHARS);
  });
});

describe("R3-05 requirement extraction", () => {
  it("does not treat instruction verbs, adverbs or 'supplied' as research topics", () => {
    const requirements = extractGenericObjectiveRequirements({
      userRequest:
        "Retrieve two beginner-friendly JavaScript courses from official provider pages. Clearly list Provider, Cost, Duration and free,, access. Use the supplied knowledge notes where relevant.",
    });
    expect(requirements.topicKeywords).not.toContain("Retrieve");
    expect(requirements.topicKeywords).not.toContain("Clearly");
    expect(requirements.topicKeywords).not.toContain("Supplied");
    expect(requirements.topicKeywords).not.toContain("Provider");
    expect(requirements.topicKeywords.some((word) => /,$/.test(word))).toBe(false);
    expect(requirements.unsupportedRequirements).not.toContain("free,,");
  });

  it("keeps genuine mandatory requirements unresolved instead of deleting them", () => {
    const requirements = extractGenericObjectiveRequirements({
      userRequest:
        "Compare two databases. Every option must be accredited by an independent regulator.",
    });
    expect(requirements.unsupportedRequirements.join(" ")).toContain("accredited");
  });

  it("retains real entity names", () => {
    const requirements = extractGenericObjectiveRequirements({
      userRequest: "Compare PostgreSQL and MongoDB for a beginner JavaScript project.",
    });
    expect(requirements.topicKeywords).toEqual(
      expect.arrayContaining(["PostgreSQL", "MongoDB", "JavaScript"])
    );
  });
});

const knowledgeDefinition: AgentDefinition = {
  id: owner,
  ownerId: owner,
  name: "Controlled Report Agent",
  description: "",
  instructions: "",
  knowledgeContext: { records: "Alpha = blue.\nBeta = green." },
  modelConfig: { provider: "gemini" },
  enabledTools: ["read_knowledge", "generate_report"],
  enabledSkills: [],
  outputFormat: { type: "markdown" },
  successCriteria: [],
  permissions: { allowDestructiveActions: false },
  resourceConfig: {
    maxSteps: 12,
    maxSearches: 0,
    maxWebpageReads: 0,
    maxModelCalls: 12,
    maxToolExecutionMs: 30000,
  },
  definitionVersion: 1,
};

async function assessMarkdown(options: {
  text: string;
  request?: string;
  knowledge?: Record<string, unknown> | null;
  enabledTools?: string[];
}) {
  const bytes = new TextEncoder().encode(options.text);
  const artifact: ArtifactRecord = {
    id: "33333333-3333-4333-8333-333333333333",
    run_id: run,
    owner_id: owner,
    file_name: "controlled-report.md",
    file_format: "md",
    mime_type: "text/markdown",
    storage_reference: "private",
    file_size: bytes.length,
    status: "ready",
    created_at: "2026-12-13T00:00:00Z",
  };
  const evidence: EvidenceRecord[] = [
    {
      id: "44444444-4444-4444-8444-000000000001",
      run_id: run,
      step_id: null,
      source_url: null,
      excerpt: "Alpha = blue. Beta = green.",
      source_reference: { tool: "read_knowledge" },
      verification_method: "schema_check",
      verification_status: "verified",
      retrieved_at: "2026-12-13T00:00:00Z",
      metadata: { fullContent: "Alpha = blue.\nBeta = green." },
    },
  ];
  const taskState: RunTaskState = {
    analysis: null,
    plan: null,
    observations: [
      {
        stepSequence: 1,
        actionName: "generate_report",
        status: "completed",
        summary: "Stored report",
      },
    ],
    generatedArtifactIds: [artifact.id],
    userInputs: [],
    pendingQuestion: null,
    pendingApproval: null,
    lastCompletionRejectionReason: null,
  };
  return evaluateCompletionWithVerification({
    ownerId: owner,
    runId: run,
    definition: {
      ...knowledgeDefinition,
      knowledgeContext:
        options.knowledge === null
          ? {}
          : (options.knowledge ?? knowledgeDefinition.knowledgeContext),
      enabledTools: options.enabledTools ?? knowledgeDefinition.enabledTools,
    },
    userRequest:
      options.request ??
      "Reproduce both supplied records accurately in a Markdown report.",
    taskState,
    steps: [],
    evidence,
    artifacts: [artifact],
    artifactStorage: {
      downloadArtifact: async () => ({ artifact, bytes }),
    } as unknown as PrivateArtifactStorageService,
  });
}

const correctReport = `# QA Controlled Report

## Summary

Fictional fixture records reproduction report.

## Reference Records

Alpha = blue.
Beta = green.
`;

describe("R3-03 knowledge-backed Markdown verification", () => {
  it("M01: correct two-record report completes", async () => {
    const result = await assessMarkdown({ text: correctReport });
    expect(result.outcome).toBe("completed");
    expect(result.genericObjective?.verifiedEntityCount).toBe(2);
    expect(result.genericObjective?.requirements.requireRetrievedSources).toBe(false);
  });

  it("M02: a missing record is not completion", async () => {
    const result = await assessMarkdown({
      text: correctReport.replace("Beta = green.\n", ""),
    });
    expect(result.passed).toBe(false);
    expect(result.genericObjective?.verifiedEntityCount).toBe(1);
    expect(
      result.report.issues.some(
        (issue) => issue.code === "KNOWLEDGE_RECORD_QUANTITY_UNMET"
      )
    ).toBe(true);
  });

  it("M03: an incorrect value contradicts the supplied knowledge", async () => {
    const result = await assessMarkdown({
      text: correctReport.replace("Alpha = blue.", "Alpha = red."),
    });
    expect(result.passed).toBe(false);
    expect(
      result.report.issues.some(
        (issue) => issue.code === "KNOWLEDGE_RECORD_CONTRADICTED"
      )
    ).toBe(true);
    expect(
      result.report.criteria.find(
        (criterion) => criterion.criterionId === "knowledge_record_accuracy"
      )?.status
    ).toBe("contradicted");
  });

  it("M04: duplicate records count once", async () => {
    const result = await assessMarkdown({
      text: `${correctReport}\nAlpha = blue.\n`,
    });
    expect(result.outcome).toBe("completed");
    expect(result.genericObjective?.verifiedEntityCount).toBe(2);
    expect(result.genericObjective?.distinctRawEntityCount).toBe(2);
  });

  it("M05: an unsupported additional claim is not verified", async () => {
    const result = await assessMarkdown({
      text: `${correctReport}\nGamma = red.\n`,
    });
    expect(result.passed).toBe(false);
    expect(
      result.report.issues.some(
        (issue) => issue.code === "KNOWLEDGE_UNSUPPORTED_CLAIM"
      )
    ).toBe(true);
  });

  it("M06: an explicit web-evidence requirement is not satisfied by stored knowledge", async () => {
    const result = await assessMarkdown({
      text: correctReport,
      request:
        "Use official web research to confirm each fact, then reproduce the supplied records in a Markdown report.",
    });
    expect(result.passed).toBe(false);
    expect(result.genericObjective?.requirements.requireRetrievedSources).toBe(true);
  });

  it("M07: a non-quantitative report has no invented numeric requirement", async () => {
    const result = await assessMarkdown({
      text: correctReport,
      request:
        "Write a short Markdown report describing the supplied records from the workspace knowledge.",
    });
    expect(result.genericObjective?.requirements.minRequiredResults).toBeNull();
    expect(result.outcome).toBe("completed");
  });

  it("M08: list and table formatting is parsed and verified", async () => {
    const list = await assessMarkdown({
      text: "# Records\n\n- Alpha = blue\n- Beta = green\n",
    });
    expect(list.outcome).toBe("completed");

    const table = await assessMarkdown({
      text: "# Records\n\n| Record | Value |\n| --- | --- |\n| Alpha | blue |\n| Beta | green |\n",
    });
    expect(table.outcome).toBe("completed");
    expect(table.genericObjective?.verifiedEntityCount).toBe(2);
  });

  it("M09: no trusted knowledge means no knowledge-backed completion", async () => {
    const result = await assessMarkdown({
      text: correctReport,
      knowledge: null,
      enabledTools: ["generate_report"],
    });
    expect(
      result.genericObjective?.criteria.some((c) =>
        c.criterionId.startsWith("knowledge_")
      ) ?? false
    ).toBe(false);
  });
});

describe("R3-04 spreadsheet proposal normalization", () => {
  const record = {
    name: "Example Merit Scholarship",
    provider: "Example Foundation",
    sourceUrl: "https://example.org/merit",
    supportingExcerpt: "Class 11 students in Gujarat may apply.",
  };

  it("accepts validated scholarship records without model-authored worksheets", () => {
    const parsed = generateSpreadsheetInputSchema.safeParse(
      normalizeScholarshipSpreadsheetArguments({
        filename: "scholarship-discovery-results.xlsx",
        scholarshipRecords: [record],
      })
    );
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.sheets.map((sheet) => sheet.name)).toEqual([
        "Scholarship Shortlist",
        "Eligibility Analysis",
        "Sources & Verification",
      ]);
    }
  });

  it("accepts null eligibility rules as absent optional information", () => {
    const parsed = generateSpreadsheetInputSchema.safeParse(
      normalizeScholarshipSpreadsheetArguments({
        scholarshipRecords: [{ ...record, eligibilityRules: null }],
      })
    );
    expect(parsed.success).toBe(true);
  });

  it("still rejects a proposal with neither worksheets nor records", () => {
    const parsed = generateSpreadsheetInputSchema.safeParse(
      normalizeScholarshipSpreadsheetArguments({ filename: "empty.xlsx" })
    );
    expect(parsed.success).toBe(false);
  });

  it("still rejects malformed worksheet rows and excessive record counts", () => {
    const malformed = generateSpreadsheetInputSchema.safeParse({
      sheets: [{ name: "Sheet1", columns: ["A", "B"], rows: [["only-one"]] }],
    });
    expect(malformed.success).toBe(false);

    const excessive = generateSpreadsheetInputSchema.safeParse({
      scholarshipRecords: Array.from({ length: 6 }, () => record),
    });
    expect(excessive.success).toBe(false);
  });

  it("builds the deterministic three-sheet workbook from structured records", () => {
    const proposal = evaluateScholarshipWorkbookProposal({
      arguments: {
        filename: "scholarship-discovery-results.xlsx",
        scholarshipRecords: [record],
      },
      profile: null,
      evidence: [],
      runId: run,
    });
    expect((proposal.sheets ?? []).map((sheet) => sheet.name)).toEqual([
      "Scholarship Shortlist",
      "Eligibility Analysis",
      "Sources & Verification",
    ]);
  });
});
