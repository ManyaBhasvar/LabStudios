import { expect, test } from "@playwright/test";

test.describe("Infrastructure smoke tests", () => {
  test("loads landing page and displays product identity without console errors", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Dynamic AI Agent Studio", level: 1 })
    ).toBeVisible();
    await expect(
      page.getByText("You define the agent. We make it reliable.")
    ).toBeVisible();
    await expect(
      page.getByText("Dynamic AI Harness", { exact: true })
    ).toBeVisible();
    await expect(
      page.getByText("Scholarship Discovery Agent", { exact: true })
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("exposes safe health check JSON without credentials or unimplemented providers", async ({
    request,
  }) => {
    const response = await request.get("/api/health");
    expect([200, 503]).toContain(response.status());

    const bodyText = await response.text();
    expect(bodyText).not.toMatch(/postgres|sb_secret|service_role|gemini|tavily/i);

    const payload = JSON.parse(bodyText) as {
      status: string;
      checks: { database: string; schema: string };
      checkedAt: string;
    };
    expect(["healthy", "unhealthy"]).toContain(payload.status);
    expect(payload.checks).toBeDefined();
    expect(typeof payload.checkedAt).toBe("string");

    if (response.status() === 200) {
      expect(payload.status).toBe("healthy");
      expect(payload.checks.database).toBe("connected");
      expect(payload.checks.schema).toBe("ready");
    }
  });

  test("enforces non-cacheable session headers and workspace isolation when configured", async ({
    browser,
    request,
  }) => {
    const sessionCheck = await request.get("/api/session");
    expect([200, 503]).toContain(sessionCheck.status());
    expect(sessionCheck.headers()["cache-control"]).toContain("no-store");

    if (sessionCheck.status() !== 200) {
      return;
    }

    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    try {
      const resA1 = await contextA.request.get("/api/session");
      const resA2 = await contextA.request.get("/api/session");
      const resB1 = await contextB.request.get("/api/session");

      const dataA1 = (await resA1.json()) as { workspaceId: string };
      const dataA2 = (await resA2.json()) as { workspaceId: string };
      const dataB1 = (await resB1.json()) as { workspaceId: string };

      expect(dataA1.workspaceId).toBe(dataA2.workspaceId);
      expect(dataA1.workspaceId).not.toBe(dataB1.workspaceId);

      const cookiesA = await contextA.cookies();
      const sessionCookieA = cookiesA.find(
        (cookie) => cookie.name === "das_demo_session"
      );
      expect(sessionCookieA?.httpOnly).toBe(true);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
