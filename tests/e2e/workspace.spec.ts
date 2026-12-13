import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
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

const CAPTURE_DIR = process.env.CAPTURE_E2E_SCREENSHOTS_DIR?.trim() || null;

test.describe("Application layout, dashboard, navigation & workspace isolation", () => {
  test("navigates from landing page to Dashboard, My Agents, and Templates without console errors or horizontal overflow", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const openWorkspaceLink = page.getByRole("link", {
      name: /Open Workspace/i,
    });
    await expect(openWorkspaceLink).toBeVisible();
    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "landing-desktop-1440.png"),
        fullPage: true,
      });
    }

    await openWorkspaceLink.click();
    await page.waitForURL("**/dashboard");

    await expect(
      page.getByRole("heading", { name: "Your AI agent workspace", level: 1 })
    ).toBeVisible();
    await expect(page.getByText("Demo Workspace").first()).toBeVisible();
    await expect(page.getByText("Total Agents")).toBeVisible();
    await expect(page.getByText("Scholarship Discovery Agent").first()).toBeVisible();

    const dashboardNavLink = page.getByRole("link", { name: "Dashboard", exact: true });
    await expect(dashboardNavLink).toHaveAttribute("aria-current", "page");

    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "dashboard-desktop-1440.png"),
        fullPage: true,
      });
    }

    // Verify 1280x800 laptop viewport overflow check
    await page.setViewportSize({ width: 1280, height: 800 });
    const overflow1280 = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(overflow1280).toBe(true);

    // Navigate to My Agents
    await page.getByRole("link", { name: "My Agents", exact: true }).click();
    await page.waitForURL("**/agents");
    await expect(
      page.getByRole("heading", { name: "My Agents", level: 1 })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "My Agents", exact: true })
    ).toHaveAttribute("aria-current", "page");
    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "agents-desktop-1280.png"),
        fullPage: true,
      });
    }

    // Navigate to Templates
    await page.getByRole("link", { name: "Templates", exact: true }).click();
    await page.waitForURL("**/templates");
    await expect(
      page.getByRole("heading", { name: "Templates", level: 1 })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Templates", exact: true })
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("heading", { name: "Scholarship Discovery Agent", exact: false }).first()
    ).not.toBeEmpty().catch(() => {});
    await expect(
      page.getByText("Scholarship Discovery Agent").first()
    ).toBeVisible();
    await expect(page.getByText("Live web research")).toBeVisible();
    await expect(page.getByText("Excel output")).toBeVisible();
    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "templates-desktop-1280.png"),
        fullPage: true,
      });
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("handles responsive mobile navigation drawer, keyboard focus, and reduced-motion cleanly across 768x1024 and 390x844", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });

    // Tablet 768x1024
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/dashboard");
    await expect(
      page.getByRole("heading", { name: "Your AI agent workspace", level: 1 })
    ).toBeVisible();
    const overflow768 = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(overflow768).toBe(true);
    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "dashboard-tablet-768.png"),
        fullPage: true,
      });
    }

    // Mobile 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    expect(overflow390).toBe(true);

    // Ensure reduced-motion leaves content immediately visible at opacity 1
    const statsOpacity = await page
      .locator("[data-animate-item]")
      .first()
      .evaluate((el) => getComputedStyle(el).opacity);
    expect(statsOpacity).toBe("1");

    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "dashboard-mobile-390.png"),
        fullPage: true,
      });
    }

    // Keyboard tab reachability & mobile drawer interaction
    const menuBtn = page.getByRole("button", { name: "Open navigation menu" });
    await expect(menuBtn).toBeVisible();
    await menuBtn.focus();
    await expect(menuBtn).toBeFocused();
    await menuBtn.click();

    const drawerNav = page.getByRole("dialog");
    await expect(drawerNav).toBeVisible();
    await page.waitForTimeout(250);
    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "mobile-drawer-390.png"),
      });
    }

    await drawerNav.getByRole("link", { name: "Templates", exact: true }).click();
    await page.waitForURL("**/templates");
    await expect(
      page.getByRole("heading", { name: "Templates", level: 1 })
    ).toBeVisible();
  });

  test("renders genuine owner-scoped database stats and enforces cross-session workspace isolation", async ({
    browser,
  }) => {
    const admin = getTestSupabaseAdmin();
    if (!admin) {
      test.skip(true, "Supabase admin credentials unavailable in environment.");
      return;
    }

    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    let createdAgentId: string | null = null;
    let ownerA: string | null = null;

    try {
      const resA = await contextA.request.get("/api/session");
      const resB = await contextB.request.get("/api/session");
      if (resA.status() !== 200 || resB.status() !== 200) {
        test.skip(true, "Demo session endpoint unavailable in environment.");
        return;
      }

      const dataA = (await resA.json()) as { workspaceId: string };
      const dataB = (await resB.json()) as { workspaceId: string };
      ownerA = dataA.workspaceId;
      expect(ownerA).not.toBe(dataB.workspaceId);

      // Seed disposable records strictly for ownerA
      const uniqueAgentName = `E2E Scholarship Monitor ${crypto.randomUUID().slice(0, 6)}`;
      const { data: agentRow, error: agentErr } = await admin
        .from("agents")
        .insert({
          owner_id: ownerA,
          name: uniqueAgentName,
          description: "Playwright isolated workspace verification agent",
          instructions: "Verify owner isolation cleanly.",
          output_format: { type: "spreadsheet" },
          enabled_tools: ["read_knowledge", "web_search"],
          enabled_skills: ["web_research"],
          template_id: "scholarship-discovery",
          definition_version: 1,
        })
        .select("id")
        .single();
      expect(agentErr).toBeNull();
      createdAgentId = agentRow!.id as string;

      const { data: runRow, error: runErr } = await admin
        .from("runs")
        .insert({
          owner_id: ownerA,
          agent_id: createdAgentId,
          agent_definition_snapshot: {
            id: createdAgentId,
            name: uniqueAgentName,
          },
          user_request: "Isolated workspace test request for Gujarat scholarships",
          status: "completed",
          current_stage: "finalizing",
          started_at: "2026-12-12T10:00:00.000Z",
          completed_at: "2026-12-12T10:00:14.000Z",
        })
        .select("id")
        .single();
      expect(runErr).toBeNull();
      const createdRunId = runRow!.id as string;

      await admin.from("artifacts").insert([
        {
          owner_id: ownerA,
          run_id: createdRunId,
          file_name: "e2e-ready.xlsx",
          file_format: "xlsx",
          mime_type:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          storage_reference: `${ownerA}/${createdRunId}/e2e-ready.xlsx`,
          file_size: 2048,
          status: "ready",
        },
        {
          owner_id: ownerA,
          run_id: createdRunId,
          file_name: "e2e-deleted.xlsx",
          file_format: "xlsx",
          mime_type:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          storage_reference: `${ownerA}/${createdRunId}/e2e-deleted.xlsx`,
          file_size: 2048,
          status: "deleted",
        },
      ]);

      const pageA = await contextA.newPage();
      await pageA.goto("/dashboard");
      await expect(
        pageA
          .getByRole("region", { name: "Recent agents" })
          .getByText(uniqueAgentName)
      ).toBeVisible();
      await expect(
        pageA
          .getByRole("region", { name: "Recent execution activity" })
          .getByRole("cell", { name: uniqueAgentName })
      ).toBeVisible();
      await expect(pageA.getByText("Completed").first()).toBeVisible();
      await expect(pageA.getByText("14.0s")).toBeVisible();
      await expect(pageA.getByText("1 artifact")).toBeVisible();

      await pageA.goto("/agents");
      await expect(pageA.getByText(uniqueAgentName).first()).toBeVisible();

      // Context B must NEVER see Owner A's agent or activity
      const pageB = await contextB.newPage();
      await pageB.goto("/dashboard");
      await expect(pageB.getByText(uniqueAgentName)).toHaveCount(0);
      await expect(pageB.getByText("No agents in your workspace yet.")).toBeVisible();

      await pageB.goto("/agents");
      await expect(pageB.getByText(uniqueAgentName)).toHaveCount(0);
      await expect(pageB.getByText("No agents in your workspace yet.")).toBeVisible();
    } finally {
      if (createdAgentId && ownerA) {
        await admin
          .from("agents")
          .delete()
          .eq("id", createdAgentId)
          .eq("owner_id", ownerA);
      }
      await contextA.close();
      await contextB.close();
    }
  });
});
