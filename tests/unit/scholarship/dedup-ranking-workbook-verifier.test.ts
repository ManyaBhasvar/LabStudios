import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  SCHOLARSHIP_WORKBOOK_FILENAME,
  SCHOLARSHIP_WORKBOOK_SHEETS,
} from "@/core/scholarship/schemas";
import { classifyScholarshipSourceUrl } from "@/core/scholarship/source-verifier";
import { verifyScholarshipDeliverable } from "@/core/scholarship/verification-adapter";
import {
  buildScholarshipWorkbookInput,
  buildVerifiedScholarshipFindings,
} from "@/core/scholarship/workbook-builder";
import { PrivateArtifactStorageService } from "@/lib/artifacts/storage";
import { buildWorkbookBuffer } from "@/tools/spreadsheet-generator";
import type { ArtifactRecord } from "@/types/artifact";
import type { EvidenceRecord } from "@/types/evidence";
import {
  FIXTURE_10_INCOMPATIBLE_SCALE_AND_CURRENCY,
  FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL,
  FIXTURE_2_EXPIRED_SCHOLARSHIP,
  FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE,
  FIXTURE_4_DISQUALIFIED_LEVEL,
  FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1,
  FIXTURE_7_FORMULA_INJECTION_RECORD,
  FIXTURE_8_UNRETRIEVED_URL_RECORD,
  SYNTHETIC_GUJARAT_CLASS11_PROFILE,
  SYNTHETIC_REFERENCE_NOW,
} from "../../fixtures/scholarships/cases";

function makeEvidenceRow(
  runId: string,
  sourceUrl: string,
  fullText: string
): EvidenceRecord {
  return {
    id: crypto.randomUUID(),
    run_id: runId,
    step_id: null,
    source_url: sourceUrl,
    excerpt: fullText.slice(0, 400),
    source_reference: { tool: "read_webpage", truncated: false },
    verification_method: "url_fetch",
    verification_status: "verified",
    retrieved_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
    metadata: { toolId: "read_webpage", fullContent: fullText },
  };
}

function createInMemoryArtifactStorage(
  artifacts: ArtifactRecord[],
  buffers: Map<string, Uint8Array>
): PrivateArtifactStorageService {
  const fakeClient = {
    storage: {
      from() {
        return {
          async upload(path: string, data: Uint8Array) {
            buffers.set(path, data);
            return { error: null };
          },
          async download(path: string) {
            const bytes = buffers.get(path);
            if (!bytes) {
              return { data: null, error: { message: "Not found" } };
            }
            return {
              data: new Blob([Buffer.from(bytes)]),
              error: null,
            };
          },
          async remove(paths: string[]) {
            for (const p of paths) buffers.delete(p);
            return { error: null };
          },
        };
      },
    },
    from() {
      return {
        select() {
          return {
            eq(_col: string, val: string) {
              return {
                async maybeSingle() {
                  return {
                    data: artifacts.find((a) => a.id === val) ?? null,
                    error: null,
                  };
                },
                eq(_c2: string, o2: string) {
                  return {
                    async maybeSingle() {
                      return {
                        data:
                          artifacts.find((a) => a.id === val && a.owner_id === o2) ??
                          null,
                        error: null,
                      };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
  return new PrivateArtifactStorageService(fakeClient as never);
}

describe("Deduplication, Ranking, Source Authority, Workbook & Verifier", () => {
  const OWNER_ID = crypto.randomUUID();
  const RUN_ID = crypto.randomUUID();

  it("classifies official gov/edu portals, secondary aggregators, and unknown domains conservatively", () => {
    expect(classifyScholarshipSourceUrl("https://scholarships.gov.in/scheme")).toBe(
      "official_government"
    );
    expect(classifyScholarshipSourceUrl("https://iitgn.ac.in/fellowship")).toBe(
      "official_institution"
    );
    expect(
      classifyScholarshipSourceUrl("https://www.buddy4study.com/scholarship/x")
    ).toBe("secondary_aggregator");
    expect(
      classifyScholarshipSourceUrl("https://national-scholarships-portal.example.org/apply")
    ).toBe("unknown");
  });

  it("deduplicates overlapping listings preferring official primary sources and ranks deterministically", () => {
    const evidence: EvidenceRecord[] = [
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText
      ),
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.sourceUrl,
        FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.extractedText
      ),
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_2_EXPIRED_SCHOLARSHIP.sourceUrl,
        FIXTURE_2_EXPIRED_SCHOLARSHIP.extractedText
      ),
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.sourceUrl,
        FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.extractedText
      ),
    ];

    evidence.push(makeEvidenceRow(RUN_ID, FIXTURE_4_DISQUALIFIED_LEVEL.sourceUrl,
      `${FIXTURE_4_DISQUALIFIED_LEVEL.name}. Open for first-year B.Tech undergraduate engineering students. Science students in India require 85% percentage. Deadline: 2026-10-15.`));

    const { rankedFindings, deduplicationStats } =
      buildVerifiedScholarshipFindings({
        extractedRecords: [
          FIXTURE_5_AGGREGATOR_DUPLICATE_OF_FIXTURE_1.record,
          FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record,
          FIXTURE_2_EXPIRED_SCHOLARSHIP.record,
          FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.record,
          FIXTURE_4_DISQUALIFIED_LEVEL,
          FIXTURE_10_INCOMPATIBLE_SCALE_AND_CURRENCY,
        ],
        profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
        evidence,
        runId: RUN_ID,
        now: SYNTHETIC_REFERENCE_NOW,
      });

    expect(deduplicationStats.inputCount).toBe(6);
    expect(deduplicationStats.mergedCount).toBe(1);
    expect(deduplicationStats.uniqueCount).toBe(5);

    // Top ranked must be the verified, official, open, eligible Gujarat merit scholarship
    expect(rankedFindings[0].extracted.name).toBe(
      FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record.name
    );
    expect(rankedFindings[0].source.classification).toBe("official_government");
    expect(rankedFindings[0].source.verificationStatus).toBe("verified");
    expect(rankedFindings[0].mergedSourceUrls.length).toBeGreaterThanOrEqual(2);

    // Second must be open, verified, potentially_eligible income-restricted scheme
    expect(rankedFindings[1].extracted.name).toBe(
      FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.record.name
    );
    expect(rankedFindings[1].eligibility.overallStatus).toBe("potentially_eligible");

    // Expired & disqualified must sit below open matches
    const lastTwoNames = rankedFindings.slice(-2).map((f) => f.extracted.name);
    expect(lastTwoNames).toContain(FIXTURE_2_EXPIRED_SCHOLARSHIP.record.name);
    expect(lastTwoNames).toContain(FIXTURE_4_DISQUALIFIED_LEVEL.name);
  });

  it("generates a 3-sheet XLSX neutralizing formula injection and passes Scholarship Verification Adapter", async () => {
    const evidence: EvidenceRecord[] = [
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText
      ),
      makeEvidenceRow(
        RUN_ID,
        "https://scholarships.gov.in/formula-test",
        "Applications are open for Class 11 and Class 12 Science stream students"
      ),
    ];

    const formulaWithDistinctUrl = {
      ...FIXTURE_7_FORMULA_INJECTION_RECORD,
      officialUrl: "https://scholarships.gov.in/formula-test",
      sourceUrl: "https://scholarships.gov.in/formula-test",
    };

    const { rankedFindings } = buildVerifiedScholarshipFindings({
      extractedRecords: [
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.record,
        formulaWithDistinctUrl,
      ],
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      evidence,
      runId: RUN_ID,
      now: SYNTHETIC_REFERENCE_NOW,
    });

    const workbookInput = buildScholarshipWorkbookInput({
      findings: rankedFindings,
    });
    expect(workbookInput.filename).toBe(SCHOLARSHIP_WORKBOOK_FILENAME);
    expect(workbookInput.sheets.map((s) => s.name)).toEqual([
      ...SCHOLARSHIP_WORKBOOK_SHEETS,
    ]);

    const { buffer } = await buildWorkbookBuffer(workbookInput);

    const parsedWb = new ExcelJS.Workbook();
    await parsedWb.xlsx.load(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer);
    expect(parsedWb.worksheets.map((w) => w.name)).toEqual([
      ...SCHOLARSHIP_WORKBOOK_SHEETS,
    ]);

    const storageRef = `${OWNER_ID}/${RUN_ID}/wb.xlsx`;
    const artifact: ArtifactRecord = {
      id: crypto.randomUUID(),
      run_id: RUN_ID,
      owner_id: OWNER_ID,
      file_name: SCHOLARSHIP_WORKBOOK_FILENAME,
      file_format: "xlsx",
      mime_type:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: storageRef,
      file_size: buffer.byteLength,
      status: "ready",
      created_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
    };
    const buffers = new Map([[storageRef, new Uint8Array(buffer)]]);
    const storage = createInMemoryArtifactStorage([artifact], buffers);

    const verifyRes = await verifyScholarshipDeliverable({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      artifacts: [artifact],
      artifactStorage: storage,
      evidence,
      verifiedFindings: rankedFindings,
    });

    expect(verifyRes.passed).toBe(true);
    expect(verifyRes.formulaInjectionSafe).toBe(true);
    expect(verifyRes.unretrievedUrlsFound).toHaveLength(0);
    expect(verifyRes.inspectedShortlistRows).toBe(2);
  });

  it("blocks workbook containing unretrieved fabricated scholarship URLs", async () => {
    const evidence: EvidenceRecord[] = [
      makeEvidenceRow(
        RUN_ID,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.sourceUrl,
        FIXTURE_1_OPEN_ELIGIBLE_OFFICIAL.extractedText
      ),
    ];

    const { rankedFindings } = buildVerifiedScholarshipFindings({
      extractedRecords: [FIXTURE_8_UNRETRIEVED_URL_RECORD],
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      evidence,
      runId: RUN_ID,
      now: SYNTHETIC_REFERENCE_NOW,
    });

    const workbookInput = buildScholarshipWorkbookInput({
      findings: rankedFindings,
    });
    const { buffer } = await buildWorkbookBuffer(workbookInput);

    const storageRef = `${OWNER_ID}/${RUN_ID}/bad.xlsx`;
    const artifact: ArtifactRecord = {
      id: crypto.randomUUID(),
      run_id: RUN_ID,
      owner_id: OWNER_ID,
      file_name: SCHOLARSHIP_WORKBOOK_FILENAME,
      file_format: "xlsx",
      mime_type:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: storageRef,
      file_size: buffer.byteLength,
      status: "ready",
      created_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
    };
    const buffers = new Map([[storageRef, new Uint8Array(buffer)]]);
    const storage = createInMemoryArtifactStorage([artifact], buffers);

    const verifyRes = await verifyScholarshipDeliverable({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      artifacts: [artifact],
      artifactStorage: storage,
      evidence,
      verifiedFindings: rankedFindings,
    });

    expect(verifyRes.passed).toBe(false);
    expect(verifyRes.unretrievedUrlsFound).toContain(
      FIXTURE_8_UNRETRIEVED_URL_RECORD.sourceUrl
    );
    expect(
      verifyRes.issues.some((i) => i.code === "SCHOLARSHIP_UNRETRIEVED_URLS")
    ).toBe(true);
  });

  it("supports honest zero-match workbooks without fabricating scholarships", async () => {
    const workbookInput = buildScholarshipWorkbookInput({
      findings: [],
      zeroMatchSummaryNote: "Zero scholarships matched after searching official portals.",
      inspectedSourcesFallback: [
        {
          url: "https://scholarships.gov.in/checked-page",
          note: "Checked portal; no open Class 11 Science matches found.",
        },
      ],
    });
    const { buffer } = await buildWorkbookBuffer(workbookInput);

    const storageRef = `${OWNER_ID}/${RUN_ID}/zero.xlsx`;
    const artifact: ArtifactRecord = {
      id: crypto.randomUUID(),
      run_id: RUN_ID,
      owner_id: OWNER_ID,
      file_name: SCHOLARSHIP_WORKBOOK_FILENAME,
      file_format: "xlsx",
      mime_type:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: storageRef,
      file_size: buffer.byteLength,
      status: "ready",
      created_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
    };
    const buffers = new Map([[storageRef, new Uint8Array(buffer)]]);
    const storage = createInMemoryArtifactStorage([artifact], buffers);

    const verifyRes = await verifyScholarshipDeliverable({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      artifacts: [artifact],
      artifactStorage: storage,
      evidence: [
        makeEvidenceRow(
          RUN_ID,
          "https://scholarships.gov.in/checked-page",
          "Checked portal; no matching Class 11 Science scholarships currently listed."
        ),
      ],
    });

    expect(verifyRes.passed).toBe(true);
    expect(verifyRes.inspectedShortlistRows).toBe(1);
  });

  it("QA-02 & QA-05: classifies indiascholarships.in as secondary aggregator, keeps Official Application URL as Unknown, uses integer rank, and blocks mislabeled workbooks", async () => {
    const aggregatorUrl = "https://www.indiascholarships.in/gujarat-merit-scholarship";
    const aggText = [
      "Gujarat State Secondary Merit Listing 2026",
      "Class 11 Science Gujarat students scoring 80%+. Annual income criteria mentioned; official portal at https://scholarships.gov.in/gujarat-portal.",
      "Deadline details on portal.",
    ].join("\n");

    expect(classifyScholarshipSourceUrl(aggregatorUrl)).toBe("secondary_aggregator");

    const evidence: EvidenceRecord[] = [makeEvidenceRow(RUN_ID, aggregatorUrl, aggText)];
    const { rankedFindings } = buildVerifiedScholarshipFindings({
      extractedRecords: [
        {
          ...FIXTURE_3_INCOME_UNKNOWN_POTENTIALLY_ELIGIBLE.record,
          name: "Gujarat Secondary Aggregator Listing",
          officialUrl: aggregatorUrl,
          sourceUrl: aggregatorUrl,
          supportingExcerpt: "Class 11 Science Gujarat students scoring 80%+",
        },
      ],
      profile: SYNTHETIC_GUJARAT_CLASS11_PROFILE,
      evidence,
      runId: RUN_ID,
      now: SYNTHETIC_REFERENCE_NOW,
    });

    expect(rankedFindings[0].source.classification).toBe("secondary_aggregator");
    // Unretrieved gov portal must NEVER be promoted into officialUrl; secondary URL must NEVER be promoted either
    expect(rankedFindings[0].source.officialUrl).toBeNull();

    const wbInput = buildScholarshipWorkbookInput({ findings: rankedFindings });
    const row = wbInput.sheets[0].rows[0];
    expect(row[2]).toBe("Unknown"); // Official Application URL
    expect(row[3]).toBe(aggregatorUrl); // Research Source URL
    expect(row[4]).toBe("Secondary Listing (Aggregator)");
    expect(typeof row[8]).toBe("number"); // Integer Relevance Rank (0-100), not "%"
    expect(String(row[11])).toMatch(/^Retrieved Secondary Source/);

    // Now test verification rejection if secondary aggregator is mislabeled as official or uses "85%"
    const badWbInput = buildScholarshipWorkbookInput({ findings: rankedFindings });
    badWbInput.sheets[0].rows[0][2] = aggregatorUrl; // Placed secondary URL into Official Application URL
    badWbInput.sheets[0].rows[0][8] = "85%" as unknown as number;
    badWbInput.sheets[0].rows[0][11] = "Verified via primary source description";

    const { buffer: badBuffer } = await buildWorkbookBuffer(badWbInput);
    const badRef = `${OWNER_ID}/${RUN_ID}/bad-qa02-qa05.xlsx`;
    const badArtifact: ArtifactRecord = {
      id: crypto.randomUUID(),
      run_id: RUN_ID,
      owner_id: OWNER_ID,
      file_name: SCHOLARSHIP_WORKBOOK_FILENAME,
      file_format: "xlsx",
      mime_type:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storage_reference: badRef,
      file_size: badBuffer.byteLength,
      status: "ready",
      created_at: SYNTHETIC_REFERENCE_NOW.toISOString(),
    };
    const badStorage = createInMemoryArtifactStorage(
      [badArtifact],
      new Map([[badRef, new Uint8Array(badBuffer)]])
    );

    const badVerify = await verifyScholarshipDeliverable({
      ownerId: OWNER_ID,
      runId: RUN_ID,
      artifacts: [badArtifact],
      artifactStorage: badStorage,
      evidence,
      verifiedFindings: rankedFindings,
    });

    expect(badVerify.passed).toBe(false);
    expect(
      badVerify.issues.some((i) => i.code === "SCHOLARSHIP_SECONDARY_LABELED_OFFICIAL")
    ).toBe(true);
    expect(
      badVerify.issues.some((i) => i.code === "SCHOLARSHIP_INVENTED_PERCENTAGE_SCORE")
    ).toBe(true);
  });
});
