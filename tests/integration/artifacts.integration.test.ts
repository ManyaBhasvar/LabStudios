import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  PRIVATE_ARTIFACTS_BUCKET,
  PrivateArtifactStorageService,
} from "@/lib/artifacts/storage";
import { createAgentForOwner, deleteAgentForOwner } from "@/lib/database/agents";
import { createRunForOwner } from "@/lib/database/runs";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createDefaultToolGateway } from "@/tools/index";

describe("Private artifact storage and generator integration", () => {
  it(
    "generates XLSX and Markdown artifacts, stores privately, enforces ownership, handles duplicates, and blocks unapproved deletion",
    async () => {
      const client = createServerSupabaseClient();
      const storage = new PrivateArtifactStorageService(client);
      const gateway = createDefaultToolGateway();

      const ownerA = crypto.randomUUID();
      const ownerB = crypto.randomUUID();
      const createdStoragePaths: string[] = [];

      const agent = await createAgentForOwner(client, ownerA, {
        name: "Artifact Integration Agent",
        enabled_tools: [
          "generate_spreadsheet",
          "generate_report",
          "delete_artifact",
        ],
      });

      try {
        const run = await createRunForOwner(client, ownerA, {
          agent_id: agent.id,
          user_request: "Verify private artifact storage end-to-end",
        });

        const baseContext = {
          ownerId: ownerA,
          runId: run.id,
          agentConfig: {
            agentId: agent.id,
            enabledTools: [
              "generate_spreadsheet",
              "generate_report",
              "delete_artifact",
            ],
          },
          currentStage: "synthesis",
        };

        // 1. Generate XLSX workbook and verify private storage
        const xlsxInvocationId = `xlsx-${crypto.randomUUID()}`;
        const xlsxRes = await gateway.execute<{
          artifactId: string;
          filename: string;
          fileSize: number;
          storageReference: string;
          sheetCount: number;
          totalRows: number;
        }>(
          "generate_spreadsheet",
          {
            filename: "integration-workbook.xlsx",
            sheets: [
              {
                name: "Summary",
                columns: ["Item", "Count", "FormulaInput"],
                rows: [["Verified", 10, "=1+1"]],
              },
            ],
          },
          { ...baseContext, invocationId: xlsxInvocationId }
        );

        expect(xlsxRes.status).toBe("success");
        expect(xlsxRes.data).not.toBeNull();
        createdStoragePaths.push(xlsxRes.data!.storageReference);

        // 2. Duplicate invocation idempotency check
        const dupRes = await gateway.execute<{ artifactId: string }>(
          "generate_spreadsheet",
          {
            filename: "integration-workbook.xlsx",
            sheets: [
              {
                name: "Summary",
                columns: ["Item", "Count", "FormulaInput"],
                rows: [["Verified", 10, "=1+1"]],
              },
            ],
          },
          { ...baseContext, invocationId: xlsxInvocationId }
        );
        expect(dupRes.status).toBe("success");
        expect(dupRes.data?.artifactId).toBe(xlsxRes.data!.artifactId);

        // 3. Authorized retrieval and ExcelJS content verification
        const downloaded = await storage.downloadArtifact(
          ownerA,
          xlsxRes.data!.artifactId
        );
        expect(downloaded.artifact.file_name).toBe("integration-workbook.xlsx");
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(
          Buffer.from(downloaded.bytes) as unknown as Parameters<
            ExcelJS.Workbook["xlsx"]["load"]
          >[0]
        );
        const sheet = workbook.getWorksheet("Summary");
        expect(sheet?.getRow(2).values).toEqual([
          undefined,
          "Verified",
          10,
          "'=1+1",
        ]);

        // 4. Cross-owner access rejection
        expect(
          await storage.getArtifactMetadata(ownerB, xlsxRes.data!.artifactId)
        ).toBeNull();
        await expect(
          storage.downloadArtifact(ownerB, xlsxRes.data!.artifactId)
        ).rejects.toMatchObject({ code: "FORBIDDEN_OWNERSHIP" });

        // 5. Generate Markdown report and verify retrieval
        const mdRes = await gateway.execute<{
          artifactId: string;
          storageReference: string;
        }>(
          "generate_report",
          {
            filename: "integration-report.md",
            title: "Integration Report",
            sections: [
              {
                heading: "Findings",
                content: "Verified private Markdown generation.",
                sourceUrls: ["https://example.org/source"],
              },
            ],
          },
          { ...baseContext, invocationId: `md-${crypto.randomUUID()}` }
        );
        expect(mdRes.status).toBe("success");
        createdStoragePaths.push(mdRes.data!.storageReference);

        const downloadedMd = await storage.downloadArtifact(
          ownerA,
          mdRes.data!.artifactId
        );
        expect(Buffer.from(downloadedMd.bytes).toString("utf8")).toContain(
          "# Integration Report"
        );

        // 6. Destructive deletion rejected without approval
        const deleteRes = await gateway.execute(
          "delete_artifact",
          { artifactId: xlsxRes.data!.artifactId },
          { ...baseContext, invocationId: `del-${crypto.randomUUID()}` }
        );
        expect(deleteRes.status).toBe("approval_required");
        expect(deleteRes.error?.code).toBe("APPROVAL_REQUIRED");
      } finally {
        if (createdStoragePaths.length > 0) {
          await client.storage
            .from(PRIVATE_ARTIFACTS_BUCKET)
            .remove(createdStoragePaths);
        }
        await deleteAgentForOwner(client, ownerA, agent.id);
      }
    },
    30_000
  );
});
