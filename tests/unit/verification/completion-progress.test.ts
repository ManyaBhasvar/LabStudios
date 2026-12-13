import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { computeCompletionProgressFingerprint } from "@/core/verification/completion-progress";
import type { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";

const ownerId = "11111111-1111-4111-8111-111111111111", runId = "22222222-2222-4222-8222-222222222222";
const evidence: EvidenceRecord = { id: "33333333-3333-4333-8333-333333333333", run_id: runId, step_id: null,
  source_url: "https://example.edu/course", excerpt: "Course Alpha is free.", source_reference: { tool: "read_webpage" },
  verification_method: "url_fetch", verification_status: "verified", retrieved_at: "2026-12-13T00:00:00Z", metadata: { fullContent: "Course Alpha is free." } };
const artifact: ArtifactRecord = { id: "44444444-4444-4444-8444-444444444444", owner_id: ownerId, run_id: runId,
  file_name: "comparison.xlsx", file_format: "xlsx", file_size: 100, mime_type: "application/octet-stream", status: "ready", storage_reference: "private", created_at: "2026-12-13T00:00:00Z" };
async function fingerprint(options: { evidence?: EvidenceRecord[]; artifacts?: ArtifactRecord[]; name?: string; timestamp?: string; userInputs?: { question: string; answer: string }[] } = {}) {
  const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet("Results");
  sheet.addRow(["Name", "Retrieved At"]); sheet.addRow([options.name ?? "Course Alpha", options.timestamp ?? "2026-12-13T00:00:00Z"]);
  const bytes = new Uint8Array(await book.xlsx.writeBuffer());
  return computeCompletionProgressFingerprint({ ownerId, runId, evidence: options.evidence ?? [evidence], artifacts: options.artifacts ?? [artifact],
    userInputs: options.userInputs ?? [], artifactStorage: { downloadArtifact: async () => ({ artifact, bytes }) } as unknown as PrivateArtifactStorageService });
}
describe("Content-based completion progress", () => {
  it("unchanged evidence and workbook are stable across rechecks", async () => { expect(await fingerprint()).toBe(await fingerprint()); });
  it("new event IDs, timestamps, duplicate evidence and identical regenerated artifacts do not count", async () => {
    const baseline = await fingerprint();
    expect(await fingerprint({ evidence: [evidence, { ...evidence, id: ownerId, retrieved_at: "2026-12-14T00:00:00Z" }],
      artifacts: [artifact, { ...artifact, id: ownerId }], timestamp: "2026-12-14T00:00:00Z" })).toBe(baseline);
  });
  it("replans and model wording have no place in the content fingerprint", async () => {
    expect(await fingerprint({ artifacts: [{ ...artifact, file_name: "wording-v2.xlsx" }] })).toBe(await fingerprint());
  });
  it("new relevant retrieved evidence allows legitimate reassessment", async () => {
    expect(await fingerprint({ evidence: [evidence, { ...evidence, id: ownerId, source_url: "https://example.edu/beta", excerpt: "Course Beta is free.", metadata: { fullContent: "Course Beta is free." } }] })).not.toBe(await fingerprint());
  });
  it("same-size content correction allows legitimate reassessment", async () => { expect(await fingerprint({ name: "Course Bravo" })).not.toBe(await fingerprint()); });
  it("new user clarification counts, its receipt timestamp does not", async () => {
    expect(await fingerprint({ userInputs: [{ question: "Which level?", answer: "Beginner" }] })).not.toBe(await fingerprint());
  });
  it("cross-owner artifacts and cross-run evidence cannot create progress", async () => {
    expect(await fingerprint({ artifacts: [artifact, { ...artifact, owner_id: runId }], evidence: [evidence, { ...evidence, run_id: ownerId }] })).toBe(await fingerprint());
  });
});
