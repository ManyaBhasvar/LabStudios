import { describe, expect, it } from "vitest";
import { evaluateScholarshipEligibility } from "@/core/scholarship/eligibility-engine";
import { verifyScholarshipDeadline } from "@/core/scholarship/deadline-verifier";
import { extractedScholarshipSchema, scholarshipEligibilityRulesSchema, SCHOLARSHIP_RELEVANCE_RANK_LEGEND } from "@/core/scholarship/schemas";
import { buildScholarshipWorkbookInput, buildVerifiedScholarshipFindings, evaluateScholarshipWorkbookProposal } from "@/core/scholarship/workbook-builder";
import { verifyScholarshipDeliverable } from "@/core/scholarship/verification-adapter";
import { buildWorkbookBuffer } from "@/tools/spreadsheet-generator";
import { SAMPLE_DEMO_STUDENT_PROFILE, formatStudentProfileKnowledge, parseSavedStudentProfile } from "@/templates/scholarship-discovery/profile-schema";
import type { EvidenceRecord } from "@/types/evidence";
import type { ArtifactRecord } from "@/types/artifact";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";

const runId = "22222222-2222-4222-8222-222222222222";
const ownerId = "11111111-1111-4111-8111-111111111111";
const now = new Date("2026-06-01T00:00:00Z");
const profile = SAMPLE_DEMO_STUDENT_PROFILE;
const sourceUrl = "https://scholarships.gov.in/synthetic-science-grant";
const body = "Synthetic Science Grant. Applications are open for higher secondary Class 11 Science students in Gujarat, India. Minimum 80% percentage. Deadline 2026-10-31.";
const record = extractedScholarshipSchema.parse({ name: "Synthetic Science Grant", provider: "Synthetic Department", sourceUrl, officialUrl: sourceUrl,
  supportingExcerpt: "Applications are open for higher secondary Class 11 Science students in Gujarat, India.",
  deadlineRaw: "2026-10-31", deadlineIsoDate: "2026-10-31", applicationStatusHint: "open",
  eligibilityRules: { allowedEducationLevels: ["higher_secondary"], allowedCountries: ["India"], allowedStatesOrRegions: ["Gujarat"], requiredStreams: ["Science"], minScore: { value: 80, scale: "percentage" } } });
function evidence(text = body, url = sourceUrl): EvidenceRecord {
  return { id: "44444444-4444-4444-8444-444444444444", run_id: runId, step_id: null, source_url: url, excerpt: text,
    source_reference: { tool: "read_webpage" }, verification_method: "url_fetch", verification_status: "verified", retrieved_at: now.toISOString(), metadata: { fullContent: text } };
}
function findings(records = [record], sources = [evidence()]) {
  return buildVerifiedScholarshipFindings({ extractedRecords: records, evidence: sources, profile, runId, now }).rankedFindings;
}

describe("Scholarship Round 2 deterministic eligibility", () => {
  it("S-R2-01: school-only profile does not satisfy degree admission", () => {
    const rules = scholarshipEligibilityRulesSchema.parse({ allowedEducationLevels: ["higher_secondary"], requiredAdmittedPrograms: ["degree"] });
    expect(evaluateScholarshipEligibility(profile, rules).educationLevelFit.status).toBe("unmatched");
  });
  it("S-R2-02: ambiguous secondary description remains unverified", () => {
    const secondary = { ...record, sourceUrl: "https://www.buddy4study.com/synthetic", eligibilityRules: scholarshipEligibilityRulesSchema.parse({ allowedEducationLevels: ["Class 11", "undergraduate"] }) };
    const result = findings([secondary], [evidence(body, secondary.sourceUrl)])[0];
    expect(result.eligibility.educationLevelFit.status).toBe("requires_review"); expect(result.eligibility.overallStatus).toBe("unknown");
  });
  it("S-R2-03: percentage cannot meet percentile threshold", () => {
    const rules = scholarshipEligibilityRulesSchema.parse({ minScore: { value: 80, scale: "percentile" } });
    expect(evaluateScholarshipEligibility(profile, rules).academicScoreFit.status).toBe("requires_review");
  });
  it("S-R2-04: missing income remains unknown after knowledge serialization", () => {
    const saved = parseSavedStudentProfile(formatStudentProfileKnowledge(profile)); expect(saved.success).toBe(true);
    const rules = scholarshipEligibilityRulesSchema.parse({ maxIncome: { amount: 600000, currency: "INR", period: "annual" } });
    expect(evaluateScholarshipEligibility(profile, rules).financialNeedFit.status).toBe("unknown");
    if (saved.success) expect(saved.data.householdIncome).toBeNull();
  });
  it("S-R2-05: secondary positive cannot override contrary official evidence", () => {
    const secondary = { ...record, sourceUrl: "https://www.buddy4study.com/synthetic" };
    const result = findings([secondary], [evidence(body, secondary.sourceUrl), evidence("Synthetic Science Grant requires degree admission and 80 percentile.")])[0];
    expect(result.eligibility.overallStatus).toBe("unknown"); expect(result.eligibility.matchingReasons).toEqual([]);
  });
  it("S-R2-06: secondary-only conditions cannot produce verified matches", () => {
    const secondary = { ...record, sourceUrl: "https://www.buddy4study.com/synthetic" };
    const result = findings([secondary], [evidence(body, secondary.sourceUrl)])[0];
    const workbook = buildScholarshipWorkbookInput({ findings: [result] });
    expect(workbook.sheets[1].rows[0].slice(1, 6).some((cell) => /^SATISFIED/i.test(String(cell)))).toBe(false);
    expect(result.eligibility.overallStatus).not.toBe("eligible");
  });
  it("S-R2-07: no inferred demographic characteristic", () => {
    const rules = scholarshipEligibilityRulesSchema.parse({ allowedEducationLevels: ["higher_secondary"], requiredDemographicGroup: "girl students only" });
    const result = evaluateScholarshipEligibility(profile, rules); expect(result.overallStatus).not.toBe("eligible"); expect(result.missingCriteria.join(" ")).toContain("demographic");
  });
  it("S-R2-08: supported criteria still allow eligible classification", () => {
    const result = findings()[0]; expect(result.eligibility.overallStatus).toBe("eligible"); expect(result.deadline.status).toBe("open");
  });
  it("S-R2-09: tampered workbook eligibility and ranks are blocked", async () => {
    const evaluated = findings(); const input = buildScholarshipWorkbookInput({ findings: evaluated });
    input.sheets[1].rows[0][1] = "Fit (admitted to degree)"; input.sheets[0].rows[0][8] = 99;
    const { buffer: bytes } = await buildWorkbookBuffer(input);
    const artifact: ArtifactRecord = { id: "33333333-3333-4333-8333-333333333333", owner_id: ownerId, run_id: runId, file_format: "xlsx", file_name: "scholarship-discovery-results.xlsx", file_size: bytes.length,
      mime_type: "application/octet-stream", storage_reference: "private", status: "ready", created_at: now.toISOString() };
    const result = await verifyScholarshipDeliverable({ ownerId, runId, artifacts: [artifact], evidence: [evidence()], verifiedFindings: evaluated, studentProfile: profile,
      artifactStorage: { downloadArtifact: async () => ({ bytes, artifact }) } as unknown as PrivateArtifactStorageService });
    expect(result.passed).toBe(false); expect(result.issues.some((i) => i.code === "SCHOLARSHIP_EVALUATED_CONTENT_MISMATCH")).toBe(true);
  });
  it("S-R2-10: official portal URL cannot establish open status", () => {
    const result = findings([{ ...record, deadlineRaw: null, deadlineIsoDate: null, applicationStatusHint: "unknown" }])[0]; expect(result.deadline.status).toBe("unknown");
  });
  it("S-R2-11: yearless deadline does not establish a current cycle", () => {
    const result = findings([{ ...record, deadlineRaw: "31 October", deadlineIsoDate: null }])[0]; expect(result.deadline.status).toBe("unknown");
    expect(verifyScholarshipDeadline({ rawDeadline: "31 October", parsedIsoDate: "2027-10-31", applicationStatusHint: "open", now }).status).toBe("unknown");
    expect(verifyScholarshipDeadline({ rawDeadline: "31 October 2026", parsedIsoDate: "2027-10-31", applicationStatusHint: "open", now }).status).toBe("requires_review");
  });
  it("runtime workbook proposal replaces model cells with evaluated findings and a visible legend", () => {
    const original = buildScholarshipWorkbookInput({ findings: findings() }); original.sheets[1].rows[0][1] = "Fit (degree admitted)";
    const result = evaluateScholarshipWorkbookProposal({ arguments: { ...original, scholarshipRecords: [record] }, profile, evidence: [evidence()], runId });
    expect(result.sheets[1].rows[0][1]).not.toContain("degree admitted");
    expect(result.sheets[0].rows.at(-1)?.[0]).toBe(SCHOLARSHIP_RELEVANCE_RANK_LEGEND);
  });
});
