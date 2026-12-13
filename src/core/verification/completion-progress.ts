import { createHash } from "node:crypto";
import { verifyGeneratedArtifact } from "@/core/verification/artifact-verifier";
import { buildEvidenceLedger } from "@/core/verification/evidence-ledger";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";

function hash(value: unknown) {
  // A refreshed retrieval timestamp does not repair an unchanged deliverable.
  return createHash("sha256").update(JSON.stringify(value).replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "[timestamp]")).digest("hex");
}

export async function computeCompletionProgressFingerprint(params: {
  ownerId: string; runId: string; evidence: readonly EvidenceRecord[];
  artifacts: readonly ArtifactRecord[]; artifactStorage: PrivateArtifactStorageService;
  userInputs: readonly { question: string; answer: string }[];
}) {
  const evidence = buildEvidenceLedger(params.evidence, params.runId)
    .filter((entry) => entry.sourceType === "webpage_extract" || entry.sourceType === "search_result")
    .map((entry) => hash([entry.sourceUrl, entry.category, entry.contentHash, entry.truncated]));
  const artifactContents: string[] = [];
  for (const artifact of params.artifacts.filter((a) => a.owner_id === params.ownerId && a.run_id === params.runId && a.status === "ready")) {
    await verifyGeneratedArtifact({ artifact, ownerId: params.ownerId, runId: params.runId,
      artifactStorage: params.artifactStorage, expectedFormat: artifact.file_format === "xlsx" ? "spreadsheet" : "markdown",
      onContentExtracted: (content) => artifactContents.push(hash([content.fileFormat, content.tables, content.markdownText])),
    });
  }
  return hash({ evidence: [...new Set(evidence)].sort(), artifacts: [...new Set(artifactContents)].sort(),
    userInputs: params.userInputs.map(({ question, answer }) => [question, answer]) });
}
