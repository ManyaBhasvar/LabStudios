import { expect, test } from "@playwright/test";

test.describe("Foundation smoke test", () => {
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
});
