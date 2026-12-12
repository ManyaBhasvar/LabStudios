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

const CAPTURE_DIR = process.env.CAPTURE_E2E_SCREENSHOTS_DIR?.trim() || null;

test.describe("Checkpoint 11 Agent Studio & Scholarship Template Setup", () => {
  const createdAgentIds: string[] = [];

  test.afterAll(async () => {
    const admin = getTestSupabaseAdmin();
    if (!admin || createdAgentIds.length === 0) return;
    await admin.from("agents").delete().in("id", createdAgentIds);
  });

  test("creates a custom agent, validates compatibility errors, edits it, and persists across reload", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/agents");
    await page.waitForLoadState("networkidle");

    await page.getByRole("link", { name: "Create Agent" }).click();
    await page.waitForURL("**/studio/new");

    await expect(
      page.getByRole("heading", { name: "New Custom Agent", level: 1 })
    ).toBeVisible();

    if (CAPTURE_DIR) {
      await page.screenshot({
        path: path.join(CAPTURE_DIR, "studio-new-desktop-1440.png"),
        fullPage: true,
      });
    }

    // 1. Trigger validation error on empty name
    await page.getByRole("button", { name: "Create Agent" }).click();
    await expect(page.locator("#agent-name-error")).toHaveText(
      "Agent name is required."
    );

    // 2. Fill custom agent details and verify compatibility warning & fix button
    await page.getByLabel(/Agent Name/i).fill("Course Research Assistant");
    await page
      .getByLabel(/^Description$/i)
      .fill("Researches accredited beginner programming courses.");
    await page
      .getByLabel(/System Instructions/i)
      .fill("Search official course documentation and compare curriculum depth.");
    await page
      .getByLabel(/Additional Knowledge Notes/i)
      .fill("Target beginner JavaScript and TypeScript syllabi.");

    // Select Markdown Report while generate_report is unchecked -> mismatch alert
    await page.getByRole("radio", { name: /Markdown Report/i }).click();
    await expect(
      page.getByText("Output format and tool mismatch")
    ).toBeVisible();
    // User inputs remain intact
    await expect(page.getByLabel(/Agent Name/i)).toHaveValue(
      "Course Research Assistant"
    );

    // Click explicit fix button
    await page
      .getByRole("button", { name: "Enable generate_report" })
      .click();
    await expect(
      page.getByText("Output format and tool mismatch")
    ).toHaveCount(0);

    // Add a success criterion
    await page
      .getByLabel("Add verification criterion")
      .fill("Include official syllabus links");
    await page.getByRole("button", { name: "Add Criterion" }).click();
    await expect(
      page.getByText("Include official syllabus links")
    ).toBeVisible();

    // Create agent and confirm redirect to /studio/[id]
    await page.getByRole("button", { name: "Create Agent" }).click();
    await page.waitForURL(/\/studio\/[0-9a-f-]+\?saved=created/i);

    const createdId = page.url().split("/studio/")[1].split("?")[0];
    createdAgentIds.push(createdId);

    await expect(
      page.getByRole("heading", { name: "Course Research Assistant", level: 1 })
    ).toBeVisible();

    // Verify persistence in /agents after full reload
    await page.goto("/agents");
    await expect(
      page.getByText("Course Research Assistant").first()
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Edit Agent" })
      .first()
      .click();
    await page.waitForURL(new RegExp(`/studio/${createdId}$`));

    // Edit agent, test unsaved changes dialog, then save
    await page.getByLabel(/Agent Name/i).fill("Course Research Assistant Updated");
    await page.getByRole("button", { name: "Back to My Agents" }).click();
    await expect(
      page.getByRole("heading", { name: "Discard unsaved changes?" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Keep Editing" }).click();

    await page.getByRole("button", { name: "Save Agent" }).click();
    await expect(
      page.getByText(/Saved "Course Research Assistant Updated" \(definition v2\)/)
    ).toBeVisible();

    await page.reload();
    await expect(page.getByLabel(/Agent Name/i)).toHaveValue(
      "Course Research Assistant Updated"
    );
    await expect(page.getByText("v2").first()).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("instantiates Scholarship Discovery template via Load Sample Profile, enforces cross-session isolation and rejects privileged API tampering", async ({
    browser,
    request,
  }) => {
    const contextA = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const contextB = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    try {
      await pageA.goto("/templates");
      await pageA.getByRole("link", { name: "Use Template" }).click();
      await pageA.waitForURL("**/templates/scholarship-discovery");

      await expect(
        pageA.getByRole("heading", {
          name: "Scholarship Discovery Template Setup",
          level: 1,
        })
      ).toBeVisible();
      await expect(
        pageA.getByText("Privacy-first profile policy")
      ).toBeVisible();

      if (CAPTURE_DIR) {
        await pageA.screenshot({
          path: path.join(CAPTURE_DIR, "template-scholarship-desktop-1280.png"),
          fullPage: true,
        });
      }

      await pageA
        .getByRole("button", { name: "Load Sample Profile" })
        .click();
      await expect(pageA.getByLabel(/Country/i)).toHaveValue("India");
      await expect(pageA.getByLabel(/Class or Academic Year/i)).toHaveValue(
        "Class 11"
      );

      // Modify field on top of sample profile
      await pageA
        .getByLabel(/Class or Academic Year/i)
        .fill("Class 12");

      await pageA
        .getByRole("button", { name: "Create Scholarship Agent" })
        .click();
      await pageA.waitForURL(/\/studio\/[0-9a-f-]+\?saved=template/i);

      const scholarshipAgentId = pageA.url().split("/studio/")[1].split("?")[0];
      createdAgentIds.push(scholarshipAgentId);

      await expect(
        pageA.getByText("Structured Student Profile Context")
      ).toBeVisible();
      await expect(pageA.getByText("Class 12")).toBeVisible();
      await expect(
        pageA.getByText("Workbook locked by template")
      ).toBeVisible();

      // Context B initializes separate demo session -> cannot view or patch Context A's agent
      await pageB.goto("/dashboard");
      await pageB.waitForLoadState("networkidle");

      // Check mobile 390x844 studio/new layout overflow cleanly
      await pageB.emulateMedia({ reducedMotion: "reduce" });
      await pageB.goto("/studio/new");
      await expect(
        pageB.getByRole("heading", { name: "New Custom Agent", level: 1 })
      ).toBeVisible();
      const overflow390 = await pageB.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      );
      expect(overflow390).toBe(true);
      if (CAPTURE_DIR) {
        await pageB.screenshot({
          path: path.join(CAPTURE_DIR, "studio-new-mobile-390.png"),
          fullPage: true,
        });
      }

      // Cross-owner studio route shows Agent not found
      await pageB.goto(`/studio/${scholarshipAgentId}`);
      await expect(
        pageB.getByRole("heading", { name: "Agent not found" })
      ).toBeVisible();

      // Cross-owner API GET & PATCH return 404
      const crossGet = await pageB.request.get(
        `/api/agents/${scholarshipAgentId}`
      );
      expect(crossGet.status()).toBe(404);

      const crossPatch = await pageB.request.patch(
        `/api/agents/${scholarshipAgentId}`,
        {
          headers: { Origin: "http://localhost:3000" },
          data: {
            name: "Unauthorized",
            modelId: "gemini-3.5-flash-lite",
            enabledTools: ["generate_spreadsheet"],
            enabledSkills: [],
            outputFormat: "spreadsheet",
          },
        }
      );
      expect([403, 404]).toContain(crossPatch.status());

      // Privileged field rejection with Context A's cookie & valid origin
      const privilegedPost = await pageA.request.post("/api/agents", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          name: "Tampered Agent",
          modelId: "gemini-3.5-flash-lite",
          enabledTools: ["generate_spreadsheet"],
          enabledSkills: [],
          outputFormat: "spreadsheet",
          allowDestructiveActions: true,
          ownerId: "00000000-0000-4000-8000-000000000000",
        },
      });
      expect(privilegedPost.status()).toBe(400);

      // Unauthenticated POST rejected (403 missing origin or 401 missing cookie)
      const unauthPost = await request.post("/api/agents", {
        headers: { Origin: "http://localhost:3000" },
        data: { name: "Anon" },
      });
      expect(unauthPost.status()).toBe(401);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
