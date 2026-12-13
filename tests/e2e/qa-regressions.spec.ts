import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

function readLocalEnvVar(key: string): string | undefined {
  if (process.env[key]?.trim()) return process.env[key]?.trim();
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return undefined;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    const v = trimmed.slice(eqIdx + 1).trim();
    if (k === key && v.length > 0) return v;
  }
  return undefined;
}

function getTestSupabaseAdmin() {
  const url = readLocalEnvVar("NEXT_PUBLIC_SUPABASE_URL");
  const key =
    readLocalEnvVar("SUPABASE_SECRET_KEY") ??
    readLocalEnvVar("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

test.describe("Checkpoint 14 Live QA Regressions (QA-01 Pause/Resume & QA-03 History Navigation)", () => {
  const createdAgentIds: string[] = [];
  const createdStoragePaths: string[] = [];

  test.afterAll(async () => {
    const admin = getTestSupabaseAdmin();
    if (!admin) return;
    if (createdStoragePaths.length > 0) {
      await admin.storage
        .from("artifacts")
        .remove(Array.from(new Set(createdStoragePaths)))
        .catch(() => {});
    }
    if (createdAgentIds.length > 0) {
      await admin.from("agents").delete().in("id", createdAgentIds);
    }
  });

  test("QA-01 & QA-03: Pause settles deterministically to Paused across reload and resumes to completion; History Open Run renders updated terminal status without manual refresh", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const admin = getTestSupabaseAdmin();
    test.skip(!admin, "Requires Supabase configuration in .env.local.");

    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();

    try {
      await page.goto("/agents");
      await page.waitForLoadState("networkidle");

      const createAgentRes = await page.request.post("/api/agents", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          name: "QA Course Research Assistant",
          description: "Researches beginner JavaScript courses",
          instructions: "Compare introductory JS courses using reliable sources.",
          modelId: "gemini-3.5-flash-lite",
          enabledTools: ["web_search", "read_webpage", "generate_spreadsheet"],
          enabledSkills: ["web_research", "spreadsheet_generation"],
          outputFormat: "spreadsheet",
          successCriteria: ["At least two courses compared in Excel"],
        },
      });
      expect(createAgentRes.status()).toBe(201);
      const agentJson = (await createAgentRes.json()) as { agent: { id: string } };
      const agentId = agentJson.agent.id;
      createdAgentIds.push(agentId);

      // Start a real persisted run via Workspace API
      const createRunRes = await page.request.post("/api/runs", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          agentId,
          objective:
            "Find and compare two free, beginner-friendly JavaScript courses and create an Excel workbook.",
        },
      });
      expect(createRunRes.status()).toBe(201);
      const runJson = (await createRunRes.json()) as {
        run: { id: string };
      };
      const runId = runJson.run.id;
      const { data: runDbRow } = await admin!
        .from("runs")
        .select("owner_id")
        .eq("id", runId)
        .single();
      const ownerId = String(runDbRow!.owner_id);

      // Seed an in-progress run whose first step commits via delayed /advance while user requests Pause
      let allowDelayedAdvance!: () => void;
      const delayedAdvanceGate = new Promise<void>((resolve) => {
        allowDelayedAdvance = resolve;
      });
      let advanceCallCount = 0;

      // Create an authentic downloadable XLSX buffer in storage for completion verification
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Courses");
      ws.addRow(["Course Name", "Provider", "Source URL"]);
      ws.addRow(["The Modern JavaScript Tutorial", "javascript.info", "https://javascript.info/"]);
      const rawBuf = await wb.xlsx.writeBuffer();
      const xlsxBytes = new Uint8Array(
        rawBuf instanceof ArrayBuffer ? rawBuf : new Uint8Array(rawBuf).buffer
      );
      const storagePath = `owners/${ownerId}/runs/${runId}/qa-courses.xlsx`;
      await admin!.storage.from("artifacts").upload(storagePath, xlsxBytes, {
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      createdStoragePaths.push(storagePath);

      const { data: artifactRow } = await admin!
        .from("artifacts")
        .insert({
          owner_id: ownerId,
          run_id: runId,
          file_name: "qa-courses.xlsx",
          file_format: "xlsx",
          mime_type:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          storage_reference: storagePath,
          file_size: xlsxBytes.byteLength,
          status: "ready",
        })
        .select("id")
        .single();

      // Update DB run to active 'running' with lease held during step 1 search
      await admin!
        .from("runs")
        .update({
          status: "running",
          current_stage: "executing",
          execution_lease_token: "e2e-pause-lease",
          execution_lease_expires_at: new Date(Date.now() + 25_000).toISOString(),
          started_at: new Date().toISOString(),
        })
        .eq("id", runId);

      // Intercept /advance:
      // Call 1 waits briefly for Pause click, updates DB to paused + 1 step committed cleanly
      // Call 2 (after Resume) updates DB to completed + ready artifact
      await page.route(`**/api/runs/${runId}/advance`, async (route) => {
        advanceCallCount += 1;
        if (advanceCallCount === 1) {
          await delayedAdvanceGate;
          // Simulate step 1 commit + server-settled pause
          await admin!
            .from("runs")
            .update({
              status: "paused",
              current_stage: "evaluating",
              cancellation_requested: false,
              execution_lease_token: null,
              execution_lease_expires_at: null,
              total_steps: 1,
              total_tokens: 1420,
              total_tool_calls: 1,
            })
            .eq("id", runId);
          const { data: updatedRun } = await admin!
            .from("runs")
            .select("*")
            .eq("id", runId)
            .single();
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              outcome: "paused",
              message: "Paused safely after committing step 1.",
              run: updatedRun,
            }),
          });
          return;
        }

        await admin!
          .from("runs")
          .update({
            status: "completed",
            current_stage: "completed",
            cancellation_requested: false,
            execution_lease_token: null,
            execution_lease_expires_at: null,
            total_steps: 2,
            total_tokens: 3100,
            total_tool_calls: 2,
            completed_at: new Date().toISOString(),
          })
          .eq("id", runId);
        const { data: completedRun } = await admin!
          .from("runs")
          .select("*")
          .eq("id", runId)
          .single();
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            outcome: "completed",
            message: "Completed course comparison.",
            run: completedRun,
          }),
        });
      });

      await page.goto(`/workspace/${agentId}?runId=${runId}`);
      await expect(page.getByRole("button", { name: "Pause Execution" }).first()).toBeVisible({
        timeout: 15_000,
      });

      // Click Pause Execution while delayed step 1 is still active
      const pauseResponsePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/runs/${runId}/pause`) &&
          res.request().method() === "POST"
      );
      await page.getByRole("button", { name: "Pause Execution" }).first().click();
      await pauseResponsePromise;

      // Release in-flight step 1 commit -> Workspace MUST settle cleanly to Paused + Resume Execution
      allowDelayedAdvance();
      await expect(page.getByRole("button", { name: "Resume Execution" }).first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page.getByText(/waiting for active operation to commit safely/i)
      ).toHaveCount(0);

      // Reload Workspace -> MUST stay Paused with Resume Execution visible (never reverted to stuck Running)
      await page.reload();
      await expect(page.getByRole("button", { name: "Resume Execution" }).first()).toBeVisible({
        timeout: 15_000,
      });

      // Click Resume Execution -> advances to Completed & shows Download Excel
      const resumeResponsePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/runs/${runId}/resume`) &&
          res.request().method() === "POST"
      );
      await page.getByRole("button", { name: "Resume Execution" }).first().click();
      await resumeResponsePromise;

      await expect(page.getByRole("button", { name: "Download Excel" }).first()).toBeVisible({
        timeout: 15_000,
      });
      await page.unroute(`**/api/runs/${runId}/advance`);

      // ===== QA-03: Create Run 2 opened while Running -> navigate to History -> update DB to partially_completed + artifact -> click Open Run in SAME tab =====
      const createRun2Res = await page.request.post("/api/runs", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          agentId,
          objective: "QA-03 history stale cache test",
        },
      });
      expect(createRun2Res.status()).toBe(201);
      const run2Json = (await createRun2Res.json()) as { run: { id: string } };
      const run2Id = run2Json.run.id;

      // Route run2 /advance harmlessly so we don't spin live Gemini during this cache check
      await page.route(`**/api/runs/${run2Id}/advance`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            outcome: "continue",
            message: "Step 1 in progress",
            run: { id: run2Id, status: "running" },
          }),
        });
      });

      await admin!
        .from("runs")
        .update({ status: "running", current_stage: "executing", started_at: new Date().toISOString() })
        .eq("id", run2Id);

      // Visit Run 2 while Running (populates Next.js Client Router Cache)
      await page.goto(`/workspace/${agentId}?runId=${run2Id}`);
      await expect(page.getByText("QA-03 history stale cache test").first()).toBeVisible({
        timeout: 15_000,
      });

      // Navigate via sidebar link to /history (client-side SPA navigation)
      await page.getByRole("link", { name: "History" }).click();
      await expect(page).toHaveURL(/\/history/, { timeout: 15_000 });

      // While user is on /history, transition Run 2 to terminal partially_completed + attach artifact in Supabase
      await admin!.from("artifacts").insert({
        owner_id: ownerId,
        run_id: run2Id,
        file_name: "qa-courses.xlsx",
        file_format: "xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        storage_reference: storagePath,
        file_size: xlsxBytes.byteLength,
        status: "ready",
      });
      await admin!
        .from("runs")
        .update({
          status: "partially_completed",
          current_stage: "partially_completed",
          total_steps: 3,
          total_tokens: 4500,
          total_tool_calls: 3,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", run2Id);

      // Reload /history so the Run 2 row renders its Open Run link (or click directly after reload of /history)
      await page.reload();
      const targetRowLink = page
        .locator(`a[href="/workspace/${agentId}?runId=${run2Id}"]`)
        .filter({ hasText: "Open Run" });
      await expect(targetRowLink).toBeVisible({ timeout: 15_000 });

      // Click Open Run in the SAME browser tab (NO page.reload() afterwards!)
      await targetRowLink.click();
      await expect(page).toHaveURL(new RegExp(`/workspace/${agentId}\\?runId=${run2Id}`), {
        timeout: 15_000,
      });

      // MUST immediately show updated terminal status ("Partially Completed") + Download Excel WITHOUT manual browser refresh!
      await expect(page.getByText("Partially Completed").first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole("button", { name: "Download Excel" }).first()).toBeVisible({
        timeout: 15_000,
      });
      expect(artifactRow?.id).toBeTruthy();
    } finally {
      await context.close();
    }
  });
});
