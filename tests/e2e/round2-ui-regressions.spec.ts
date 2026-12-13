import fs from "node:fs";
import path from "node:path";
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

test.describe("Round 2 UI Regressions (R2-06 Studio Unsaved Nav & R2-08 Historical Snapshot Version)", () => {
  const createdAgentIds: string[] = [];

  test.afterAll(async () => {
    const admin = getTestSupabaseAdmin();
    if (!admin || createdAgentIds.length === 0) return;
    await admin.from("agents").delete().in("id", createdAgentIds);
  });

  test("R2-06: Sidebar navigation from dirty Agent Studio triggers confirmation, supports Keep Editing & Discard Changes; R2-08: Historical run header clearly distinguishes snapshot v1 from current agent v2", async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const admin = getTestSupabaseAdmin();
    test.skip(!admin, "Requires Supabase configuration in .env.local.");

    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();

    try {
      // 1. Initialize demo session and create a v1 custom agent via API
      await page.goto("/agents");
      await page.waitForLoadState("networkidle");

      const createAgentRes = await page.request.post("/api/agents", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          name: "R2 UI Verification Agent",
          description: "Initial v1 description",
          instructions: "Research and compare verified sources accurately.",
          modelId: "gemini-3.5-flash-lite",
          enabledTools: ["web_search", "read_webpage", "generate_spreadsheet"],
          enabledSkills: ["web_research", "spreadsheet_generation"],
          outputFormat: "spreadsheet",
          successCriteria: ["Provide verified results"],
        },
      });
      expect(createAgentRes.status()).toBe(201);
      const createdAgentJson = (await createAgentRes.json()) as {
        agent: { id: string; updatedAt: string };
      };
      const agentId = createdAgentJson.agent.id;
      createdAgentIds.push(agentId);

      // 2. Create a v1 run in completed state BEFORE editing the agent
      const createRunRes = await page.request.post("/api/runs", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          agentId,
          objective: "Historical v1 objective for R2-08 check",
        },
      });
      expect(createRunRes.status()).toBe(201);
      const runJson = (await createRunRes.json()) as { run: { id: string } };
      const runId = runJson.run.id;

      await admin!
        .from("runs")
        .update({
          status: "completed",
          current_stage: "completed",
          total_steps: 2,
          total_tokens: 1200,
          total_tool_calls: 2,
          completed_at: new Date().toISOString(),
        })
        .eq("id", runId);

      // 3. R2-06: Open Studio /studio/[id], edit name -> Unsaved edits pending -> click Sidebar nav
      await page.goto(`/studio/${agentId}`);
      await expect(
        page.getByRole("heading", { name: "R2 UI Verification Agent", level: 1 })
      ).toBeVisible({ timeout: 15_000 });

      await page.getByLabel(/Agent Name/i).fill("R2 UI Agent Edited Draft");
      await expect(page.getByText("Unsaved edits pending")).toBeVisible();

      // Click Sidebar link ("My Agents") while dirty -> MUST show discard confirmation dialog!
      await page.getByRole("link", { name: "My Agents" }).click();
      await expect(
        page.getByRole("heading", { name: "Discard unsaved changes?" })
      ).toBeVisible({ timeout: 10_000 });
      await expect(page).toHaveURL(new RegExp(`/studio/${agentId}`));

      // Keep Editing -> stays in Studio and preserves unsaved draft
      await page.getByRole("button", { name: "Keep Editing" }).click();
      await expect(
        page.getByRole("heading", { name: "Discard unsaved changes?" })
      ).toHaveCount(0);
      await expect(page.getByLabel(/Agent Name/i)).toHaveValue(
        "R2 UI Agent Edited Draft"
      );

      // Click Sidebar link ("Dashboard") while dirty -> Discard Changes -> navigates away
      await page.getByRole("link", { name: "Dashboard" }).click();
      await expect(
        page.getByRole("heading", { name: "Discard unsaved changes?" })
      ).toBeVisible();
      await page.getByRole("button", { name: "Discard Changes" }).click();
      await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });

      // 4. R2-08: Edit saved agent from v1 -> v2 in Studio, save, then reopen historical v1 run in Workspace
      await page.goto(`/studio/${agentId}`);
      await expect(page.getByLabel(/Agent Name/i)).toHaveValue(
        "R2 UI Verification Agent"
      );
      await page
        .getByLabel(/Agent Name/i)
        .fill("R2 UI Verification Agent v2");
      await page.getByRole("button", { name: "Save Agent" }).click();
      await expect(
        page.getByText(/Saved "R2 UI Verification Agent v2" \(definition v2\)/)
      ).toBeVisible({ timeout: 15_000 });

      // Reopen historical v1 run -> header MUST clearly show Snapshot v1 AND Current agent v2!
      await page.goto(`/workspace/${agentId}?runId=${runId}`);
      await expect(
        page.getByRole("heading", { name: "R2 UI Verification Agent", level: 1 })
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Snapshot v1").first()).toBeVisible();
      await expect(page.getByText("Current agent v2").first()).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
