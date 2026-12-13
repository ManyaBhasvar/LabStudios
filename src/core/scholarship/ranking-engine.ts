import type {
  RankingBreakdown,
  VerifiedScholarshipFinding,
} from "@/core/scholarship/schemas";

export function computeScholarshipRankBreakdown(
  finding: Pick<VerifiedScholarshipFinding, "deadline" | "eligibility" | "source">
): RankingBreakdown {
  let deadlinePoints = 0;
  switch (finding.deadline.status) {
    case "open":
      deadlinePoints = 25;
      break;
    case "upcoming":
      deadlinePoints = 12;
      break;
    case "requires_review":
    case "unknown":
      deadlinePoints = 5;
      break;
    case "expired":
      deadlinePoints = -35;
      break;
  }

  let eligibilityPoints = 0;
  switch (finding.eligibility.overallStatus) {
    case "eligible":
      eligibilityPoints = 35;
      break;
    case "potentially_eligible":
      eligibilityPoints = 22;
      break;
    case "unknown":
      eligibilityPoints = 8;
      break;
    case "not_eligible":
      eligibilityPoints = -35;
      break;
  }

  let verificationPoints = 0;
  switch (finding.source.verificationStatus) {
    case "verified":
      verificationPoints = 25;
      break;
    case "partially_verified":
      verificationPoints = 16;
      break;
    case "requires_review":
    case "unknown":
      verificationPoints = 5;
      break;
    case "unverified":
    case "contradicted":
      verificationPoints = 0;
      break;
  }

  let sourceAuthorityPoints = 0;
  switch (finding.source.classification) {
    case "official_government":
      sourceAuthorityPoints = 10;
      break;
    case "official_institution":
      sourceAuthorityPoints = 8;
      break;
    case "foundation_or_provider":
      sourceAuthorityPoints = 6;
      break;
    case "unknown":
      sourceAuthorityPoints = 2;
      break;
    case "secondary_aggregator":
      sourceAuthorityPoints = 0;
      break;
  }

  const completenessPoints =
    finding.eligibility.missingCriteria.length === 0 &&
    finding.eligibility.matchingReasons.length >= 2
      ? 5
      : finding.eligibility.matchingReasons.length >= 1
        ? 2
        : 0;

  const rawTotal =
    deadlinePoints +
    eligibilityPoints +
    verificationPoints +
    sourceAuthorityPoints +
    completenessPoints;

  // Guarantee expired or explicitly disqualified opportunities rank strictly below active matches
  let totalScore = Math.max(0, Math.min(100, rawTotal));
  if (
    finding.deadline.status === "expired" ||
    finding.eligibility.overallStatus === "not_eligible"
  ) {
    totalScore = Math.min(totalScore, 20);
  }

  const explanation = [
    `Deadline (${finding.deadline.status}): ${deadlinePoints >= 0 ? `+${deadlinePoints}` : deadlinePoints}`,
    `Eligibility (${finding.eligibility.overallStatus}): ${eligibilityPoints >= 0 ? `+${eligibilityPoints}` : eligibilityPoints}`,
    `Evidence (${finding.source.verificationStatus}): +${verificationPoints}`,
    `Source (${finding.source.classification}): +${sourceAuthorityPoints}`,
    `Fit completeness: +${completenessPoints}`,
    `=> Deterministic Relevance Rank ${totalScore}/100 (sorting signal only; unresolved criteria still govern eligibility)`,
  ].join("; ");

  return {
    totalScore,
    deadlinePoints,
    eligibilityPoints,
    verificationPoints,
    sourceAuthorityPoints,
    completenessPoints,
    explanation,
  };
}

export function rankScholarshipFindings(
  findings: readonly VerifiedScholarshipFinding[]
): VerifiedScholarshipFinding[] {
  return findings
    .map((finding) => ({
      ...finding,
      ranking: computeScholarshipRankBreakdown(finding),
    }))
    .sort((a, b) => {
      if (b.ranking.totalScore !== a.ranking.totalScore) {
        return b.ranking.totalScore - a.ranking.totalScore;
      }
      return a.extracted.name.localeCompare(b.extracted.name);
    });
}
