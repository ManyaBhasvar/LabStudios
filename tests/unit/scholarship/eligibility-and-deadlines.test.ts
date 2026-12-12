import { describe, expect, it } from "vitest";
import { verifyScholarshipDeadline } from "@/core/scholarship/deadline-verifier";
import { evaluateScholarshipEligibility } from "@/core/scholarship/eligibility-engine";
import { scholarshipEligibilityRulesSchema } from "@/core/scholarship/schemas";
import { studentProfileSchema } from "@/templates/scholarship-discovery/profile-schema";
import {
  FIXTURE_10_INCOMPATIBLE_SCALE_AND_CURRENCY,
  FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL,
  FIXTURE_2_EXPIRED_SCHOLARSHIP,
  FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE,
  FIXTURE_4_DISQUALIFIED_LEVEL,
  FIXTURE_6_MISSING_YEAR_DEADLINE,
  SYNTHETIC_GUJARAT_CLASS11_PROFILE,
  SYNTHETIC_REFERENCE_NOW,
} from "../../fixtures/scholarships/cases";

describe("Scholarship Deadline Verification (Injectable Clock)", () => {
  it("verifies open deadline when date >= now and portal confirms open cycle", () => {
    const res = verifyScholarshipDeadline({
      rawDeadline: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.deadlineRaw,
      parsedIsoDate: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.deadlineIsoDate,
      applicationStatusHint: "open",
      cycleNote: FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.applicationCycleNote,
      now: SYNTHETIC_REFERENCE_NOW,
    });
    expect(res.status).toBe("open");
    expect(res.parsedIsoDate).toBe("2026-10-31");
  });

  it("verifies expired deadline cleanly against injected date", () => {
    const res = verifyScholarshipDeadline({
      rawDeadline: FIXTURE_2_EXPIRED_SCHOLARSHIP.record.deadlineRaw,
      parsedIsoDate: FIXTURE_2_EXPIRED_SCHOLARSHIP.record.deadlineIsoDate,
      applicationStatusHint: "closed",
      cycleNote: FIXTURE_2_EXPIRED_SCHOLARSHIP.record.applicationCycleNote,
      now: SYNTHETIC_REFERENCE_NOW,
    });
    expect(res.status).toBe("expired");
    expect(res.parsedIsoDate).toBe("2025-12-31");
  });

  it("refuses to invent a missing year for partial month-day deadlines", () => {
    const res = verifyScholarshipDeadline({
      rawDeadline: FIXTURE_6_MISSING_YEAR_DEADLINE.deadlineRaw,
      parsedIsoDate: FIXTURE_6_MISSING_YEAR_DEADLINE.deadlineIsoDate,
      applicationStatusHint: "unknown",
      now: SYNTHETIC_REFERENCE_NOW,
    });
    expect(res.status).toBe("unknown");
    expect(res.parsedIsoDate).toBeNull();
  });

  it("does NOT mark a future date as open when application status is unknown", () => {
    const res = verifyScholarshipDeadline({
      rawDeadline: FIXTURE_10_INCOMPATIBLE_SCALE_AND_CURRENCY.deadlineRaw,
      parsedIsoDate: FIXTURE_10_INCOMPATIBLE_SCALE_AND_CURRENCY.deadlineIsoDate,
      applicationStatusHint: "unknown",
      cycleNote: FIXTURE_10_INCOMPATIBLE_SCALE_AND_CURRENCY.applicationCycleNote,
      now: SYNTHETIC_REFERENCE_NOW,
    });
    expect(res.status).toBe("requires_review");
    expect(res.parsedIsoDate).toBe("2026-09-15");
  });

  it("classifies upcoming and ambiguous numeric deadlines accurately", () => {
    const upcoming = verifyScholarshipDeadline({
      rawDeadline: "2026-09-01",
      applicationStatusHint: "upcoming",
      cycleNote: "Applications opening soon",
      now: SYNTHETIC_REFERENCE_NOW,
    });
    expect(upcoming.status).toBe("upcoming");

    const ambiguousSlash = verifyScholarshipDeadline({
      rawDeadline: "05/06/2026",
      applicationStatusHint: "open",
      now: SYNTHETIC_REFERENCE_NOW,
    });
    expect(ambiguousSlash.status).toBe("requires_review");
    expect(ambiguousSlash.parsedIsoDate).toBeNull();
  });
});

describe("Deterministic Scholarship Eligibility Matching", () => {
  it("marks full matching open merit profile as eligible", () => {
    const res = evaluateScholarshipEligibility(
      SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.eligibilityRules
    );
    expect(res.overallStatus).toBe("eligible");
    expect(res.academicScoreFit.status).toBe("matched");
    expect(res.educationLevelFit.status).toBe("matched");
    expect(res.geographyFit.status).toBe("matched");
    expect(res.streamFit.status).toBe("matched");
    expect(res.disqualifyingReasons).toHaveLength(0);
  });

  it("classifies income-capped scholarship with unknown student income as potentially_eligible, never eligible", () => {
    const res = evaluateScholarshipEligibility(
      SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.record.eligibilityRules
    );
    expect(res.overallStatus).toBe("potentially_eligible");
    expect(res.financialNeedFit.status).toBe("unknown");
    expect(res.missingCriteria.some((m) => m.includes("Household income"))).toBe(true);
  });

  it("classifies education level mismatch as not_eligible", () => {
    const res = evaluateScholarshipEligibility(
      SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      FIXTURE_4_DISQUALIFIED_LEVEL.eligibilityRules
    );
    expect(res.overallStatus).toBe("not_eligible");
    expect(res.educationLevelFit.status).toBe("unmatched");
    expect(res.disqualifyingReasons.length).toBeGreaterThan(0);
  });

  it("flags incompatible score scales (percentage vs GPA 4.0) and incompatible currencies (INR vs USD) as requires_review", () => {
    const profileWithInr = studentProfileSchema.parse({
      ...SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      householdIncome: { amount: 200000, currency: "INR", period: "annual" },
    });

    const res = evaluateScholarshipEligibility(
      profileWithInr,
      FIXTURE_10_INCOMPATIBLE_SCALE_AND_CURRENCY.eligibilityRules
    );
    expect(res.academicScoreFit.status).toBe("requires_review");
    expect(res.financialNeedFit.status).toBe("requires_review");
    expect(res.overallStatus).toBe("potentially_eligible");
  });

  it("evaluates boolean AND and OR condition groups accurately", () => {
    const rules = scholarshipEligibilityRulesSchema.parse({
      allowedCountries: ["India"],
      conditionGroups: [
        {
          groupLabel: "Target Stream OR Group",
          logic: "OR",
          clauses: [
            { field: "stream", expectedValues: ["Arts"] },
            { field: "stream", expectedValues: ["Science"] },
          ],
        },
        {
          groupLabel: "Class & State AND Group",
          logic: "AND",
          clauses: [
            { field: "education_level", expectedValues: ["Class 11"] },
            { field: "state", expectedValues: ["Gujarat"] },
          ],
        },
      ],
    });

    const passRes = evaluateScholarshipEligibility(SYNTHETIC_GUJARAT_CLASS11_PROFILE, rules);
    expect(passRes.conditionGroupResults.every((g) => g.status === "matched")).toBe(true);

    const failAnd = evaluateScholarshipEligibility(
      studentProfileSchema.parse({
        ...SYNTHETIC_GUJARAT_CLASS11_PROFILE,
        stateOrRegion: "Maharashtra",
      }),
      rules
    );
    expect(failAnd.overallStatus).toBe("not_eligible");
  });
});
