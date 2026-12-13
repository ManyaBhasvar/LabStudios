import { z } from "zod";
import {
  SCHOLARSHIP_WORKBOOK_SHEETS,
  extractedScholarshipSchema,
  type ExtractedScholarshipRecord,
} from "@/core/scholarship/schemas";
import {
  buildScholarshipWorkbookInput,
  buildVerifiedScholarshipFindings,
} from "@/core/scholarship/workbook-builder";
import { buildEvidenceLedger } from "@/core/verification/evidence-ledger";
import {
  COMPACT_SYNTHESIS_EXCERPT_CHARS,
  COMPACT_SYNTHESIS_MAX_EVIDENCE,
} from "@/core/recovery/output-truncation";
import type { StudentProfile } from "@/templates/scholarship-discovery/profile-schema";
import type { GenerateSpreadsheetInput } from "@/tools/schemas";
import type { EvidenceRecord } from "@/types/evidence";

/**
 * Compact structured synthesis used only after provider output truncation.
 * It carries no worksheet layout: trusted code builds every sheet.
 */
export const compactScholarshipSynthesisSchema = z.object({
  outcome: z.enum(["candidates", "insufficient_evidence"]),
  candidates: z
    .array(
      z.object({
        name: z.string().trim().min(3).max(200),
        provider: z.string().trim().min(1).max(160),
        sourceUrl: z.string().trim().min(5).max(500),
        officialUrl: z.string().trim().max(500).nullable().default(null),
        awardBenefit: z
          .string()
          .trim()
          .max(300)
          .default("Not established by retrieved evidence"),
        supportingExcerpt: z.string().trim().min(10).max(COMPACT_SYNTHESIS_EXCERPT_CHARS),
        unresolved: z.array(z.string().trim().max(200)).max(6).default([]),
      })
    )
    .max(4)
    .default([]),
  summary: z.string().trim().max(600).default(""),
});

export type CompactScholarshipSynthesis = z.infer<
  typeof compactScholarshipSynthesisSchema
>;

export interface RecoverableEvidenceSummary {
  usable: boolean;
  retrievedUrls: string[];
  discoveryUrls: string[];
}

/** Evidence may only back a fallback deliverable when a source was retrieved. */
export function summarizeRecoverableEvidence(
  evidence: readonly EvidenceRecord[],
  runId: string
): RecoverableEvidenceSummary {
  const ledger = buildEvidenceLedger(evidence, runId);
  const retrievedUrls = ledger
    .filter((entry) => entry.category === "retrieved_source" || entry.category === "verified_excerpt")
    .map((entry) => entry.sourceUrl)
    .filter((url): url is string => Boolean(url));
  const discoveryUrls = ledger
    .filter((entry) => entry.category === "discovery_snippet")
    .map((entry) => entry.sourceUrl)
    .filter((url): url is string => Boolean(url));
  return {
    usable: retrievedUrls.length > 0,
    retrievedUrls,
    discoveryUrls,
  };
}

/**
 * Builds a compact corrective request that keeps the mandatory objective
 * requirements and existing evidence references, without asking the model to
 * repeat large source text or author worksheet structure.
 */
export function buildCompactSynthesisRequest(params: {
  userRequest: string;
  evidence: readonly EvidenceRecord[];
  runId: string;
}): { systemInstruction: string; input: string } {
  const ledger = buildEvidenceLedger(params.evidence, params.runId);
  const prioritized = [...ledger]
    .sort((a, b) => {
      const rank = (category: string) => (category === "retrieved_source" ? 0 : category === "verified_excerpt" ? 1 : 2);
      return rank(a.category) - rank(b.category);
    })
    .slice(0, COMPACT_SYNTHESIS_MAX_EVIDENCE)
    .map((entry) => ({
      url: entry.sourceUrl,
      category: entry.category,
      excerpt: (entry.excerpt ?? "").slice(0, COMPACT_SYNTHESIS_EXCERPT_CHARS),
    }));

  const systemInstruction = [
    "You produce compact structured research findings only.",
    "Trusted code builds the workbook; never emit worksheet rows, columns or formatting.",
    "Use only facts present in the supplied evidence excerpts.",
    "Never invent eligibility, deadlines, award amounts, income limits or official URLs.",
    "Mark anything not established as unresolved. Preserve uncertainty.",
    "If no candidate scholarship identity is supported by the evidence, return outcome \"insufficient_evidence\" with an empty candidates array.",
  ].join(" ");

  const input = JSON.stringify({
    objective: params.userRequest,
    answerShape:
      '{"outcome":"candidates"|"insufficient_evidence","candidates":[{"name","provider","sourceUrl","officialUrl","awardBenefit","supportingExcerpt","unresolved":[]}],"summary"}',
    evidence: prioritized,
  });

  return { systemInstruction, input };
}

/** Converts validated compact candidates into the existing extracted-record contract. */
export function compactCandidatesToExtractedRecords(
  synthesis: CompactScholarshipSynthesis
): ExtractedScholarshipRecord[] {
  if (synthesis.outcome !== "candidates") {
    return [];
  }
  const records: ExtractedScholarshipRecord[] = [];
  for (const candidate of synthesis.candidates) {
    const parsed = extractedScholarshipSchema.safeParse({
      name: candidate.name,
      provider: candidate.provider,
      officialUrl: candidate.officialUrl,
      sourceUrl: candidate.sourceUrl,
      awardBenefit: candidate.awardBenefit,
      deadlineRaw: null,
      deadlineIsoDate: null,
      applicationStatusHint: "unknown",
      applicationCycleNote: null,
      eligibilityRules: {
        unverifiedCriteriaNotes: [
          "Recovered from truncated synthesis; eligibility conditions were not established by structured analysis.",
          ...candidate.unresolved.slice(0, 4),
        ],
      },
      supportingExcerpt: candidate.supportingExcerpt,
      extractionNotes: "Compact recovery synthesis; deterministic workbook construction.",
    });
    if (parsed.success) {
      records.push(parsed.data);
    }
  }
  return records;
}

/**
 * Deterministic fallback deliverable. When compact candidates exist they are
 * re-evaluated through the existing eligibility/source/ranking engines; when no
 * trustworthy candidate identity exists the workbook lists inspected sources
 * with explicitly unknown classifications instead of invented records.
 */
export function buildRecoveredScholarshipWorkbook(params: {
  evidence: readonly EvidenceRecord[];
  runId: string;
  profile: StudentProfile | null;
  synthesis?: CompactScholarshipSynthesis | null;
}): { input: GenerateSpreadsheetInput; findingCount: number; recordCount: number } {
  const { evidence, runId, profile, synthesis = null } = params;
  const records = synthesis ? compactCandidatesToExtractedRecords(synthesis) : [];
  const findings =
    profile && records.length > 0
      ? buildVerifiedScholarshipFindings({
          extractedRecords: records,
          profile,
          evidence,
          runId,
        }).rankedFindings
      : [];

  const inspectedSourcesFallback = evidence
    .filter((entry) => entry.run_id === runId && entry.source_url)
    .slice(0, 6)
    .map((entry) => ({
      url: entry.source_url as string,
      note: "Inspected during research after the model output was truncated; no verified qualifying record was established.",
    }));

  if (findings.length > 0) {
    return {
      input: buildScholarshipWorkbookInput({ findings }),
      findingCount: findings.length,
      recordCount: records.length,
    };
  }

  return {
    input: buildScholarshipWorkbookInput({
      findings: [],
      zeroMatchSummaryNote:
        "Model synthesis was truncated before a validated shortlist could be produced. This workbook lists only inspected sources with unknown classifications; no scholarship was verified.",
      inspectedSourcesFallback,
    }),
    findingCount: 0,
    recordCount: records.length,
  };
}

/** Stable invocation identity prevents duplicate fallback artifacts on resume. */
export function computeRecoveryWorkbookInvocationId(runId: string): string {
  return `${runId}-recovery-workbook`;
}

export const RECOVERY_WORKBOOK_SHEET_NAMES = SCHOLARSHIP_WORKBOOK_SHEETS;
