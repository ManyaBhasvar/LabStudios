import type { AgentDefinition, RunTaskState } from "@/core/harness/types";
import type {
  ArtifactVerificationResult,
  ClaimVerificationResult,
  CriterionEvaluationResult,
  SourceVerificationResult,
} from "@/core/verification/schemas";
import type { RunStepRecord } from "@/types/run";

export function evaluateSuccessCriteria(params: {
  definition: AgentDefinition;
  taskState: RunTaskState;
  steps: readonly RunStepRecord[];
  sources: readonly SourceVerificationResult[];
  claims: readonly ClaimVerificationResult[];
  artifacts: readonly ArtifactVerificationResult[];
  expectedSheetName?: string;
  requiredColumns?: readonly string[];
  minDataRows?: number;
}): CriterionEvaluationResult[] {
  const {
    definition,
    taskState,
    steps,
    sources,
    claims,
    artifacts,
    expectedSheetName,
    requiredColumns = [],
    minDataRows = 1,
  } = params;

  const criteria: CriterionEvaluationResult[] = [];
  const expectedFormat = definition.outputFormat.type;
  const expectedExt = expectedFormat === "spreadsheet" ? "xlsx" : "md";

  // 1. Required deliverable exists and verified structurally
  const matchingArtifact = artifacts.find(
    (a) => a.fileFormat === expectedExt && a.structuralValid && a.storageAvailable
  );
  criteria.push({
    criterionId: `required_artifact_${expectedExt}`,
    description: `Deliverable ${expectedExt.toUpperCase()} artifact exists, is stored safely, and passes structural checks.`,
    required: true,
    verificationMethod: "structural",
    evidenceReferences: matchingArtifact ? [matchingArtifact.artifactId] : [],
    status: matchingArtifact ? "verified" : "unverified",
    reason: matchingArtifact
      ? `Verified "${matchingArtifact.filename}" (${matchingArtifact.fileFormat}).`
      : `No verified ready .${expectedExt} deliverable found.`,
  });

  // 2. Workbook sheet & column structural checks when applicable
  if (expectedFormat === "spreadsheet" && matchingArtifact) {
    const sheetOk =
      !expectedSheetName || matchingArtifact.sheetNames.includes(expectedSheetName);
    const colsOk = requiredColumns.every((col) =>
      matchingArtifact.columnsFound.some(
        (found) => found.toLowerCase() === col.toLowerCase()
      )
    );
    const rowsOk = (matchingArtifact.rowCount ?? 0) >= minDataRows;

    criteria.push({
      criterionId: "xlsx_structure_integrity",
      description: `Workbook contains valid sheets, columns${requiredColumns.length ? ` (${requiredColumns.join(", ")})` : ""}, >= ${minDataRows} data row(s), and no unsafe formulas.`,
      required: true,
      verificationMethod: "structural",
      evidenceReferences: [matchingArtifact.artifactId],
      status:
        sheetOk && colsOk && rowsOk && matchingArtifact.formulaInjectionSafe
          ? "verified"
          : "unverified",
      reason:
        sheetOk && colsOk && rowsOk && matchingArtifact.formulaInjectionSafe
          ? `Worksheets=[${matchingArtifact.sheetNames.join(", ")}], rows=${matchingArtifact.rowCount ?? 0}, formulaSafe=true.`
          : matchingArtifact.issues.join("; ") || "Workbook structural requirements unmet.",
    });
  }

  // 3. Required tool execution success & no unresolved terminal failure on latest step
  const completedSteps = steps.filter((s) => s.status === "completed");
  const recoveredArtifactStep =
    taskState.observations.some((o) => o.status === "completed") &&
    Boolean(matchingArtifact);
  const lastStep = steps[steps.length - 1];
  const latestStepFailed = Boolean(lastStep && lastStep.status === "failed");

  criteria.push({
    criterionId: "required_tools_succeeded",
    description: "At least one authorized tool step succeeded and latest step did not leave an unresolved failure.",
    required: true,
    verificationMethod: "deterministic",
    evidenceReferences: completedSteps.map((s) => s.id),
    status:
      (completedSteps.length > 0 || recoveredArtifactStep) && !latestStepFailed
        ? "verified"
        : "unverified",
    reason: latestStepFailed
      ? `Latest step (${lastStep.action_name}) failed; resolve or recover before finishing.`
      : completedSteps.length > 0 || recoveredArtifactStep
        ? `${completedSteps.length} completed execution step(s) recorded.`
        : "No successful tool execution step recorded.",
  });

  // 4. External source verification when web_search was performed and webpage extraction was enabled
  const discoveryOnlyCount = sources.filter(
    (s) => s.category === "discovery_snippet"
  ).length;
  const retrievedWebSources = sources.filter(
    (s) => s.category === "retrieved_source" && (s.status === "verified" || s.status === "partially_verified")
  );
  if (discoveryOnlyCount > 0 && definition.enabledTools.includes("read_webpage")) {
    criteria.push({
      criterionId: "source_evidence_retrieved",
      description: "Live web search results are backed by retrieved source extraction (not search snippets alone).",
      required: false,
      verificationMethod: "deterministic",
      evidenceReferences: retrievedWebSources.map((s) => s.evidenceId),
      status: retrievedWebSources.length > 0 ? "verified" : "unverified",
      reason:
        retrievedWebSources.length > 0
          ? `${retrievedWebSources.length} retrieved webpage source(s) recorded alongside discovery snippets.`
          : "Only discovery search snippets exist; read_webpage extraction has not retrieved full source content.",
    });
  }

  // 5. Claim check gate when claims were submitted
  if (claims.length > 0) {
    const failedClaims = claims.filter(
      (c) => c.status === "unverified" || c.status === "contradicted"
    );
    const reviewClaims = claims.filter((c) => c.status === "requires_review");
    criteria.push({
      criterionId: "structured_claims_verified",
      description: "Explicit factual claims match retrieved run evidence without fabricated excerpts or contradictions.",
      required: true,
      verificationMethod: "deterministic",
      evidenceReferences: claims
        .map((c) => c.evidenceId)
        .filter((id): id is string => Boolean(id)),
      status:
        failedClaims.length > 0
          ? failedClaims.some((c) => c.status === "contradicted")
            ? "contradicted"
            : "unverified"
          : reviewClaims.length > 0
            ? "requires_review"
            : "verified",
      reason:
        failedClaims.length > 0
          ? `${failedClaims.length} claim(s) failed verification (${failedClaims.map((c) => c.claimId).join(", ")}).`
          : reviewClaims.length > 0
            ? `${reviewClaims.length} claim(s) require manual semantic review.`
            : `All ${claims.length} structured claim(s) matched retrieved evidence.`,
    });
  }

  // 6. Preserve arbitrary custom natural-language criteria honestly as requires_review / unverified
  definition.successCriteria.forEach((prose, idx) => {
    criteria.push({
      criterionId: `custom_criterion_${idx + 1}`,
      description: prose,
      required: false,
      verificationMethod: "natural_language",
      evidenceReferences: [],
      status: "unverified",
      reason:
        "Natural-language criterion cannot be proven solely by deterministic structural validation; manual confirmation recommended.",
    });
  });

  return criteria;
}
