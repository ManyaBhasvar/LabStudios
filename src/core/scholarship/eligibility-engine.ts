import type {
  ConditionClause,
  ConditionGroup,
  CriterionEvaluation,
  CriterionStatus,
  EligibilityEvaluationResult,
  OverallEligibilityStatus,
  ScholarshipEligibilityRules,
} from "@/core/scholarship/schemas";
import type { StudentProfile } from "@/templates/scholarship-discovery/profile-schema";

const EDUCATION_LEVEL_ALIASES: Record<string, string> = {
  middle_school: "middle_school",
  "middle school": "middle_school",
  "class 8": "middle_school",
  "class 9": "high_school",
  "class 10": "high_school",
  high_school: "high_school",
  "high school": "high_school",
  secondary: "high_school",
  higher_secondary: "higher_secondary",
  "higher secondary": "higher_secondary",
  "senior secondary": "higher_secondary",
  "10+2": "higher_secondary",
  "class 11": "higher_secondary",
  "class 12": "higher_secondary",
  "11th": "higher_secondary",
  "12th": "higher_secondary",
  undergraduate: "undergraduate",
  ug: "undergraduate",
  bachelor: "undergraduate",
  bachelors: "undergraduate",
  "b.tech": "undergraduate",
  "b.sc": "undergraduate",
  postgraduate: "postgraduate",
  pg: "postgraduate",
  masters: "postgraduate",
  master: "postgraduate",
  doctoral: "doctoral",
  phd: "doctoral",
  diploma: "diploma",
  vocational: "vocational",
};

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeEducationLevel(value: string): string {
  const norm = normalizeToken(value);
  return EDUCATION_LEVEL_ALIASES[norm] ?? norm;
}

function normalizeStreamTokens(stream: string): Set<string> {
  const norm = normalizeToken(stream);
  const tokens = new Set<string>([norm]);
  if (
    /\b(science|pcm|pcb|physics|chemistry|biology|maths|mathematics|engineering|tech|stem|cs|computer)\b/.test(
      norm
    )
  ) {
    tokens.add("science");
    tokens.add("stem");
  }
  if (/\b(commerce|accounting|finance|business)\b/.test(norm)) {
    tokens.add("commerce");
  }
  if (/\b(arts|humanities|literature|history)\b/.test(norm)) {
    tokens.add("arts");
    tokens.add("humanities");
  }
  return tokens;
}

function isSchoolOnlyStudent(profile: StudentProfile): boolean {
  const lvl = normalizeEducationLevel(profile.educationLevel);
  return (
    lvl === "middle_school" ||
    lvl === "high_school" ||
    lvl === "higher_secondary"
  );
}

const POST_SECONDARY_ADMISSION_TOKENS = new Set([
  "diploma",
  "undergraduate",
  "postgraduate",
  "doctoral",
  "degree",
  "bachelor",
  "bachelors",
  "b.tech",
  "b.sc",
  "engineering",
  "mbbs",
  "bds",
  "college",
  "post_secondary",
]);

function evaluateEducationLevel(
  profile: StudentProfile,
  rules: ScholarshipEligibilityRules
): CriterionEvaluation {
  const admittedReqs = rules.requiredAdmittedPrograms ?? [];
  const completedReqs = rules.requiredCompletedLevels ?? [];
  const schoolStudent = isSchoolOnlyStudent(profile);

  // Explicit post-secondary admission requirement (e.g., 1st year Diploma / Degree after Class 12)
  if (
    schoolStudent &&
    (admittedReqs.some((program) => POST_SECONDARY_ADMISSION_TOKENS.has(normalizeToken(program))) ||
      completedReqs.some((c) => {
        const nc = normalizeToken(c);
        return (
          (nc === "class_12" || nc === "class 12" || nc === "hsc" || nc === "12th") &&
          schoolStudent
        );
      }))
  ) {
    const reqDesc =
      admittedReqs.length > 0
        ? `admission to [${admittedReqs.join(", ")}]`
        : `completion of [${completedReqs.join(", ")}]`;
    return {
      criterionName: "Education Level",
      status: "unmatched",
      reason: `Student is a school student (${profile.educationLevel}${profile.academicYearOrClass ? ` / ${profile.academicYearOrClass}` : ""}) without confirmed post-secondary ${reqDesc} required by this scheme.`,
    };
  }

  if (admittedReqs.length > 0 || completedReqs.length > 0) {
    return { criterionName: "Education Level", status: "unknown",
      reason: "Qualifying completed examination and actual admission have not been independently established by the saved profile." };
  }

  if (rules.allowedEducationLevels.length === 0) {
    return {
      criterionName: "Education Level",
      status: "unknown",
      reason: "No explicit education-level restriction verified in extracted text.",
    };
  }

  const requiredClasses = rules.allowedEducationLevels.flatMap((level) => {
    const match = level.match(/^(?:class|grade|standard)\s*([0-9]{1,2})$/i);
    return match ? [Number(match[1])] : [];
  });
  const currentClass = profile.academicYearOrClass?.match(/(?:class|grade|standard)\s*([0-9]{1,2})/i);
  if (requiredClasses.length > 0 && requiredClasses.length === rules.allowedEducationLevels.length &&
    (!currentClass || !requiredClasses.includes(Number(currentClass[1])))) {
    return { criterionName: "Education Level", status: currentClass ? "unmatched" : "unknown",
      reason: "The current class does not establish the specifically required school year." };
  }

  const studentLevels = new Set<string>([
    normalizeEducationLevel(profile.educationLevel),
  ]);
  if (profile.academicYearOrClass) {
    studentLevels.add(normalizeEducationLevel(profile.academicYearOrClass));
    studentLevels.add(normalizeToken(profile.academicYearOrClass));
  }

  const allowedNormalized = rules.allowedEducationLevels.map(
    normalizeEducationLevel
  );
  const allowedRaw = rules.allowedEducationLevels.map(normalizeToken);

  const hasSchoolMatch =
    allowedNormalized.some((lvl) => studentLevels.has(lvl)) ||
    allowedRaw.some((raw) => studentLevels.has(raw));
  const hasPostSecondaryTarget =
    allowedNormalized.some((lvl) => POST_SECONDARY_ADMISSION_TOKENS.has(lvl)) ||
    allowedRaw.some((raw) => POST_SECONDARY_ADMISSION_TOKENS.has(raw));

  // If secondary source ambiguously lists Class 11 alongside higher-education degree/diploma pathways without admission confirmation
  if (
    schoolStudent &&
    hasSchoolMatch &&
    hasPostSecondaryTarget &&
    rules.unverifiedCriteriaNotes.some((n) => /admission|diploma|degree|pathway|conflict/i.test(n))
  ) {
    return {
      criterionName: "Education Level",
      status: "requires_review",
      reason: `Student (${profile.academicYearOrClass ?? profile.educationLevel}) appears in mixed school/post-secondary criteria; qualifying admission pathway requires official verification.`,
    };
  }

  if (hasSchoolMatch) {
    return {
      criterionName: "Education Level",
      status: "matched",
      reason: `Student level (${profile.educationLevel}${profile.academicYearOrClass ? ` / ${profile.academicYearOrClass}` : ""}) matches allowed levels [${rules.allowedEducationLevels.join(", ")}].`,
    };
  }

  return {
    criterionName: "Education Level",
    status: "unmatched",
    reason: `Student level (${profile.educationLevel}${profile.academicYearOrClass ? ` / ${profile.academicYearOrClass}` : ""}) does not match required levels [${rules.allowedEducationLevels.join(", ")}].`,
  };
}

function evaluateGeography(
  profile: StudentProfile,
  rules: ScholarshipEligibilityRules
): CriterionEvaluation {
  if (rules.allowedCountries.length > 0) {
    const studentCountry = normalizeToken(profile.country);
    const allowedCountries = rules.allowedCountries.map(normalizeToken);
    if (!allowedCountries.includes(studentCountry)) {
      return {
        criterionName: "Geography",
        status: "unmatched",
        reason: `Country "${profile.country}" is outside allowed countries [${rules.allowedCountries.join(", ")}].`,
      };
    }
  }

  if (rules.allowedStudyDestinations.length > 0) {
    if (!profile.studyDestination) {
      return {
        criterionName: "Geography",
        status: "unknown",
        reason: `Study destination preference not provided; scholarship requires [${rules.allowedStudyDestinations.join(", ")}].`,
      };
    }
    const dest = normalizeToken(profile.studyDestination);
    const allowedDest = rules.allowedStudyDestinations.map(normalizeToken);
    if (!allowedDest.includes(dest)) {
      return {
        criterionName: "Geography",
        status: "unmatched",
        reason: `Preferred destination "${profile.studyDestination}" does not match allowed study destinations [${rules.allowedStudyDestinations.join(", ")}].`,
      };
    }
  }

  if (rules.allowedStatesOrRegions.length > 0) {
    if (!profile.stateOrRegion) {
      return {
        criterionName: "Geography",
        status: "unknown",
        reason: `State/region is restricted to [${rules.allowedStatesOrRegions.join(", ")}], and student state/region was not provided.`,
      };
    }
    const studentState = normalizeToken(profile.stateOrRegion);
    const allowedStates = rules.allowedStatesOrRegions.map(normalizeToken);
    if (!allowedStates.includes(studentState)) {
      return {
        criterionName: "Geography",
        status: "unmatched",
        reason: `State/region "${profile.stateOrRegion}" does not match required states [${rules.allowedStatesOrRegions.join(", ")}].`,
      };
    }
    return {
      criterionName: "Geography",
      status: "matched",
      reason: `Country (${profile.country}) and state/region (${profile.stateOrRegion}) match scholarship eligibility.`,
    };
  }

  if (
    rules.allowedCountries.length > 0 ||
    rules.allowedStudyDestinations.length > 0
  ) {
    return {
      criterionName: "Geography",
      status: "matched",
      reason: `Student location (${profile.country}) satisfies geographic eligibility.`,
    };
  }

  return {
    criterionName: "Geography",
    status: "unknown",
    reason: "Geographic restrictions were not explicitly stated.",
  };
}

function evaluateAcademicScore(
  profile: StudentProfile,
  rules: ScholarshipEligibilityRules
): CriterionEvaluation {
  if (!rules.minScore) {
    return {
      criterionName: "Academic Score",
      status: "unknown",
      reason: "No minimum numeric academic score threshold extracted.",
    };
  }

  if (!profile.academicScore) {
    return {
      criterionName: "Academic Score",
      status: "unknown",
      reason: `Scholarship requires at least ${rules.minScore.value} (${rules.minScore.scale}), but student academic score is unknown.`,
    };
  }

  // Never perform invalid cross-scale conversions
  if (profile.academicScore.scale !== rules.minScore.scale) {
    return {
      criterionName: "Academic Score",
      status: "requires_review",
      reason: `Cannot directly compare student score scale (${profile.academicScore.scale}) with required threshold scale (${rules.minScore.scale}).`,
    };
  }

  if (profile.academicScore.value >= rules.minScore.value) {
    return {
      criterionName: "Academic Score",
      status: "matched",
      reason: `Student score (${profile.academicScore.value} ${profile.academicScore.scale}) meets minimum ${rules.minScore.value} (${rules.minScore.scale}).`,
    };
  }

  return {
    criterionName: "Academic Score",
    status: "unmatched",
    reason: `Student score (${profile.academicScore.value} ${profile.academicScore.scale}) is below required minimum ${rules.minScore.value} (${rules.minScore.scale}).`,
  };
}

function evaluateStream(
  profile: StudentProfile,
  rules: ScholarshipEligibilityRules
): CriterionEvaluation {
  if (rules.requiredStreams.length === 0) {
    return {
      criterionName: "Stream / Field",
      status: "unknown",
      reason: "No stream/field-of-study restriction specified.",
    };
  }

  const studentStreams = new Set<string>();
  if (profile.streamOrMajor) {
    for (const tok of normalizeStreamTokens(profile.streamOrMajor)) {
      studentStreams.add(tok);
    }
  }

  if (studentStreams.size === 0) {
    return {
      criterionName: "Stream / Field",
      status: "unknown",
      reason: `Scholarship requires stream [${rules.requiredStreams.join(", ")}], which is missing in student profile.`,
    };
  }

  const matched = rules.requiredStreams.some((req) => {
    const reqTokens = normalizeStreamTokens(req);
    return Array.from(reqTokens).some((tok) => studentStreams.has(tok));
  });

  if (matched) {
    return {
      criterionName: "Stream / Field",
      status: "matched",
      reason: `Student stream fits required stream(s) [${rules.requiredStreams.join(", ")}].`,
    };
  }

  return {
    criterionName: "Stream / Field",
    status: "unmatched",
    reason: `Student stream (${profile.streamOrMajor ?? profile.intendedFieldOfStudy}) does not match required stream(s) [${rules.requiredStreams.join(", ")}].`,
  };
}

function evaluateCitizenship(
  profile: StudentProfile,
  rules: ScholarshipEligibilityRules
): CriterionEvaluation {
  if (rules.requiredCitizenship.length === 0) {
    return {
      criterionName: "Citizenship / Residency",
      status: "unknown",
      reason: "No explicit citizenship/residency requirement extracted.",
    };
  }

  if (!profile.citizenshipOrResidency) {
    return {
      criterionName: "Citizenship / Residency",
      status: "unknown",
      reason: `Scholarship requires citizenship/residency [${rules.requiredCitizenship.join(", ")}], which was not provided.`,
    };
  }

  const studentCit = normalizeToken(profile.citizenshipOrResidency);
  const allowed = rules.requiredCitizenship.map(normalizeToken);

  if (allowed.includes(studentCit)) {
    return {
      criterionName: "Citizenship / Residency",
      status: "matched",
      reason: `Citizenship/residency (${profile.citizenshipOrResidency}) matches requirement.`,
    };
  }

  return {
    criterionName: "Citizenship / Residency",
    status: "unmatched",
    reason: `Citizenship/residency (${profile.citizenshipOrResidency}) does not match [${rules.requiredCitizenship.join(", ")}].`,
  };
}

function evaluateFinancialNeed(
  profile: StudentProfile,
  rules: ScholarshipEligibilityRules
): CriterionEvaluation {
  if (!rules.maxIncome) {
    return {
      criterionName: "Financial Need",
      status: "unknown",
      reason: "No family income ceiling verified in extracted criteria.",
    };
  }

  if (!profile.householdIncome) {
    return {
      criterionName: "Financial Need",
      status: "unknown",
      reason: `Scholarship caps household income at ${rules.maxIncome.amount} ${rules.maxIncome.currency}/${rules.maxIncome.period}, and student household income was not provided.`,
    };
  }

  if (
    profile.householdIncome.currency.toUpperCase() !==
    rules.maxIncome.currency.toUpperCase()
  ) {
    return {
      criterionName: "Financial Need",
      status: "requires_review",
      reason: `Cannot directly compare student income (${profile.householdIncome.currency}) against cap currency (${rules.maxIncome.currency}) without verified FX rules.`,
    };
  }

  const annualStudentIncome =
    profile.householdIncome.period === "monthly"
      ? profile.householdIncome.amount * 12
      : profile.householdIncome.amount;
  const annualMaxIncome =
    rules.maxIncome.period === "monthly"
      ? rules.maxIncome.amount * 12
      : rules.maxIncome.amount;

  if (annualStudentIncome <= annualMaxIncome) {
    return {
      criterionName: "Financial Need",
      status: "matched",
      reason: `Annualized household income (${annualStudentIncome} ${profile.householdIncome.currency}) is within ceiling (${annualMaxIncome} ${rules.maxIncome.currency}).`,
    };
  }

  return {
    criterionName: "Financial Need",
    status: "unmatched",
    reason: `Annualized household income (${annualStudentIncome} ${profile.householdIncome.currency}) exceeds ceiling (${annualMaxIncome} ${rules.maxIncome.currency}).`,
  };
}

function evaluateClause(
  profile: StudentProfile,
  clause: ConditionClause
): CriterionStatus {
  const expected = clause.expectedValues.map(normalizeToken);

  switch (clause.field) {
    case "country":
      return expected.includes(normalizeToken(profile.country))
        ? "matched"
        : "unmatched";
    case "state":
      if (!profile.stateOrRegion) return "unknown";
      return expected.includes(normalizeToken(profile.stateOrRegion))
        ? "matched"
        : "unmatched";
    case "education_level": {
      const lvl = normalizeEducationLevel(profile.educationLevel);
      const cls = profile.academicYearOrClass
        ? normalizeEducationLevel(profile.academicYearOrClass)
        : null;
      return expected.some((v) => {
        const nv = normalizeEducationLevel(v);
        return nv === lvl || (cls !== null && nv === cls);
      })
        ? "matched"
        : "unmatched";
    }
    case "stream": {
      const tokens = new Set<string>();
      if (profile.streamOrMajor) {
        for (const t of normalizeStreamTokens(profile.streamOrMajor)) tokens.add(t);
      }
      if (tokens.size === 0) return "unknown";
      return expected.some((v) =>
        Array.from(normalizeStreamTokens(v)).some((t) => tokens.has(t))
      )
        ? "matched"
        : "unmatched";
    }
    case "citizenship":
      if (!profile.citizenshipOrResidency) return "unknown";
      return expected.includes(normalizeToken(profile.citizenshipOrResidency))
        ? "matched"
        : "unmatched";
    case "study_destination":
      if (!profile.studyDestination) return "unknown";
      return expected.includes(normalizeToken(profile.studyDestination))
        ? "matched"
        : "unmatched";
    case "min_score": {
      if (!profile.academicScore) return "unknown";
      const rawExpected = clause.expectedValues.join(" ").trim();
      const lowerExpected = rawExpected.toLowerCase();
      // Respect score scale strictly (never treat percentage as percentile or CGPA)
      const scaleMismatch =
        /\bpercentile\b/i.test(lowerExpected) ||
        (/\bpercentage\b|%/i.test(lowerExpected) &&
          profile.academicScore.scale !== "percentage") ||
        /\bcgpa\b/i.test(lowerExpected) ||
        (/\bgpa\b/i.test(lowerExpected) &&
          profile.academicScore.scale !== "gpa_4" &&
          profile.academicScore.scale !== "gpa_10");
      if (scaleMismatch) return "requires_review";
      const numMatch = rawExpected.match(/(\d+(?:\.\d+)?)/);
      const target = numMatch ? Number(numMatch[1]) : Number(clause.expectedValues[0]);
      if (!Number.isFinite(target)) return "requires_review";
      return profile.academicScore.value >= target ? "matched" : "unmatched";
    }
    case "income_cap": {
      if (!profile.householdIncome) return "unknown";
      // Free text clauses lack a typed currency and period. Use maxIncome for
      // authoritative numeric comparisons instead of guessing these units.
      return "requires_review";
    }
  }
}

function evaluateConditionGroup(
  profile: StudentProfile,
  group: ConditionGroup
): CriterionEvaluation {
  const statuses = group.clauses.map((c) => evaluateClause(profile, c));

  if (group.logic === "OR") {
    if (statuses.some((s) => s === "matched")) {
      return {
        criterionName: group.groupLabel,
        status: "matched",
        reason: `Satisfied at least one alternative in OR group "${group.groupLabel}".`,
      };
    }
    if (statuses.every((s) => s === "unmatched")) {
      return {
        criterionName: group.groupLabel,
        status: "unmatched",
        reason: `Did not satisfy any alternative in OR group "${group.groupLabel}".`,
      };
    }
    return {
      criterionName: group.groupLabel,
      status: "unknown",
      reason: `OR group "${group.groupLabel}" contains unknown criteria and could not be conclusively evaluated.`,
    };
  }

  // AND group
  if (statuses.some((s) => s === "unmatched")) {
    return {
      criterionName: group.groupLabel,
      status: "unmatched",
      reason: `Failed a mandatory condition in AND group "${group.groupLabel}".`,
    };
  }
  if (statuses.every((s) => s === "matched")) {
    return {
      criterionName: group.groupLabel,
      status: "matched",
      reason: `Satisfied all conditions in AND group "${group.groupLabel}".`,
    };
  }
  if (statuses.some((s) => s === "requires_review")) {
    return {
      criterionName: group.groupLabel,
      status: "requires_review",
      reason: `AND group "${group.groupLabel}" contains scale/format ambiguity requiring review.`,
    };
  }
  return {
    criterionName: group.groupLabel,
    status: "unknown",
    reason: `AND group "${group.groupLabel}" has unknown optional student attributes.`,
  };
}

export function evaluateScholarshipEligibility(
  profile: StudentProfile,
  rules: ScholarshipEligibilityRules
): EligibilityEvaluationResult {
  const educationLevelFit = evaluateEducationLevel(profile, rules);
  const geographyFit = evaluateGeography(profile, rules);
  const academicScoreFit = evaluateAcademicScore(profile, rules);
  const streamFit = evaluateStream(profile, rules);
  const citizenshipFit = evaluateCitizenship(profile, rules);
  const financialNeedFit = evaluateFinancialNeed(profile, rules);
  const conditionGroupResults = rules.conditionGroups.map((g) =>
    evaluateConditionGroup(profile, g)
  );

  const coreEvaluations: CriterionEvaluation[] = [
    educationLevelFit,
    geographyFit,
    academicScoreFit,
    streamFit,
    citizenshipFit,
    financialNeedFit,
    ...conditionGroupResults,
  ];

  const disqualifyingReasons = coreEvaluations
    .filter((e) => e.status === "unmatched")
    .map((e) => `${e.criterionName}: ${e.reason}`);

  const matchingReasons = coreEvaluations
    .filter((e) => e.status === "matched")
    .map((e) => `${e.criterionName}: ${e.reason}`);

  const missingCriteria: string[] = [];
  if (rules.maxIncome && financialNeedFit.status === "unknown") {
    missingCriteria.push(
      `Household income vs ${rules.maxIncome.amount} ${rules.maxIncome.currency}/${rules.maxIncome.period} cap`
    );
  }
  if (rules.minScore && academicScoreFit.status === "unknown") {
    missingCriteria.push(
      `Academic score vs ${rules.minScore.value} (${rules.minScore.scale}) minimum`
    );
  }
  if (rules.requiredStreams.length > 0 && streamFit.status === "unknown") {
    missingCriteria.push(`Academic stream (${rules.requiredStreams.join("/")})`);
  }
  if (
    rules.allowedStatesOrRegions.length > 0 &&
    !profile.stateOrRegion
  ) {
    missingCriteria.push(
      `State/region (${rules.allowedStatesOrRegions.join(", ")})`
    );
  }
  if (
    rules.requiredCitizenship.length > 0 &&
    citizenshipFit.status === "unknown"
  ) {
    missingCriteria.push(
      `Citizenship/residency (${rules.requiredCitizenship.join(", ")})`
    );
  }
  if (academicScoreFit.status === "requires_review") {
    missingCriteria.push(
      `Scale conversion review (${profile.academicScore?.scale ?? "unknown"} vs ${rules.minScore?.scale ?? "unknown"})`
    );
  }
  if (financialNeedFit.status === "requires_review") {
    missingCriteria.push(
      `Currency review (${profile.householdIncome?.currency ?? "unknown"} vs ${rules.maxIncome?.currency ?? "unknown"})`
    );
  }
  const demographicReq = rules.requiredDemographicGroup?.trim() || null;
  if (demographicReq) {
    missingCriteria.push(
      `Restricted demographic/group requirement (${demographicReq}) — not collected in privacy-safe student profile`
    );
  }
  for (const note of rules.unverifiedCriteriaNotes) {
    missingCriteria.push(note);
  }

  let overallStatus: OverallEligibilityStatus;
  if (disqualifyingReasons.length > 0) {
    overallStatus = "not_eligible";
  } else {
    const anyRequiresReviewOrUnknownIncome =
      Boolean(demographicReq) ||
      academicScoreFit.status === "requires_review" ||
      financialNeedFit.status === "requires_review" ||
      educationLevelFit.status === "requires_review" ||
      educationLevelFit.status === "unknown" ||
      rules.unverifiedCriteriaNotes.length > 0 ||
      (rules.requiredStreams.length > 0 && streamFit.status === "unknown") ||
      (rules.maxIncome !== null && financialNeedFit.status === "unknown") ||
      (rules.minScore !== null && academicScoreFit.status === "unknown") ||
      (rules.requiredCitizenship.length > 0 &&
        citizenshipFit.status === "unknown") ||
      (rules.allowedStatesOrRegions.length > 0 && !profile.stateOrRegion) ||
      conditionGroupResults.some(
        (g) => g.status === "unknown" || g.status === "requires_review"
      );

    if (matchingReasons.length === 0) {
      overallStatus = "unknown";
    } else if (anyRequiresReviewOrUnknownIncome) {
      overallStatus = "potentially_eligible";
    } else {
      overallStatus = "eligible";
    }
  }

  return {
    overallStatus,
    educationLevelFit,
    geographyFit,
    academicScoreFit,
    streamFit,
    citizenshipFit,
    financialNeedFit,
    conditionGroupResults,
    missingCriteria: Array.from(new Set(missingCriteria)),
    matchingReasons,
    disqualifyingReasons,
  };
}
