import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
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

function extractOwnerIdFromCookieValue(cookieVal: string): string | null {
  try {
    const [payloadB64] = cookieVal.split(".");
    if (!payloadB64) return null;
    const json = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as { ownerId?: string };
    return typeof json.ownerId === "string" ? json.ownerId : null;
  } catch {
    return null;
  }
}

function computeCanonicalApprovalHash(params: {
  ownerId: string;
  runId: string;
  protectedAction: string;
  targetResource: string;
  canonicalPayload: Record<string, unknown>;
}): string {
  const sortedPayload = Object.keys(params.canonicalPayload)
    .sort()
    .reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = params.canonicalPayload[key];
      return acc;
    }, {});
  const canonical = JSON.stringify({
    ownerId: params.ownerId,
    runId: params.runId,
    protectedAction: params.protectedAction,
    targetResource: params.targetResource,
    payload: sortedPayload,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

const CAPTURE_DIR = process.env.CAPTURE_E2E_CP13_DIR?.trim() || null;

test.describe("Checkpoint 13 Interactive Approvals, Downloads & Run History", () => {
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

  test("completes full approval rejection & acceptance, real XLSX & MD downloads, persistent History + snapshots, and cross-session security", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const admin = getTestSupabaseAdmin();
    test.skip(!admin, "Requires Supabase configuration in .env.local.");

    const contextA = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    const contextB = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });

    const page = await contextA.newPage();
    const pageB = await contextB.newPage();

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    try {
      // 1. Initialize isolated demo workspace A & create disposable cleanup agent
      await page.goto("/agents");
      const cookiesA = await contextA.cookies();
      const sessionA = cookiesA.find((c) => c.name === "das_demo_session");
      expect(sessionA).toBeTruthy();
      const ownerId = extractOwnerIdFromCookieValue(sessionA!.value)!;
      expect(ownerId).toBeTruthy();

      const createAgentRes = await page.request.post("/api/agents", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          name: "Checkpoint 13 Approval & Report Agent",
          description: "Produces markdown reports and validates deletion gating.",
          instructions: "Request approval cleanly before removing drafts.",
          knowledgeNotes: "",
          modelProvider: "gemini",
          modelId: "gemini-3.5-flash-lite",
          enabledTools: ["generate_report", "generate_spreadsheet", "delete_artifact"],
          enabledSkills: [],
          outputFormat: "markdown",
          successCriteria: ["Preserve artifacts unless explicitly approved."],
        },
      });
      expect(createAgentRes.status()).toBe(201);
      const { agent } = (await createAgentRes.json()) as {
        agent: { id: string };
      };
      const agentId = agent.id;
      createdAgentIds.push(agentId);

      const { data: agentRow } = await admin!
        .from("agents")
        .select("*")
        .eq("id", agentId)
        .single();

      const baseHarnessConfig = {
        version: 1,
        strategy: "research_and_compare",
        executionStage: "verify",
        activeTools: ["generate_report", "generate_spreadsheet", "delete_artifact"],
        activeSkills: [],
        contextPolicy: {
          targetTokens: 8000,
          maxOutputTokensReserve: 1200,
          retainRecentObservations: 5,
          compactionEnabled: true,
          protectOriginalObjective: true,
        },
        verificationRequirements: ["verify_artifacts"],
        adaptationPolicy: {
          loopDetectionEnabled: true,
          maxSameActionFailures: 2,
          replanningEnabled: true,
          maxReplansPerRun: 3,
        },
      };

      // --- Fixture Run A: Rejection preserves Markdown artifact ---
      const { data: rejectRun } = await admin!
        .from("runs")
        .insert({
          owner_id: ownerId,
          agent_id: agentId,
          agent_definition_snapshot: agentRow,
          user_request: "Review draft summary and request cleanup if obsolete",
          status: "awaiting_approval",
          current_stage: "evaluating",
          harness_config: baseHarnessConfig,
          harness_config_version: 1,
          total_steps: 2,
          total_tokens: 900,
          total_tool_calls: 1,
        })
        .select("id")
        .single();

      const mdText = "# Draft Findings\n\nVerified reference summary kept intact.\n";
      const mdBytes = new TextEncoder().encode(mdText);
      const keepStoragePath = `owners/${ownerId}/runs/${rejectRun!.id}/inv-keep-draft.md`;
      await admin!.storage
        .from("artifacts")
        .upload(keepStoragePath, mdBytes, { contentType: "text/markdown" });
      createdStoragePaths.push(keepStoragePath);

      const { data: keepArtifact } = await admin!
        .from("artifacts")
        .insert({
          owner_id: ownerId,
          run_id: rejectRun!.id,
          file_name: "keep-draft-summary.md",
          file_format: "md",
          mime_type: "text/markdown",
          storage_reference: keepStoragePath,
          file_size: mdBytes.byteLength,
          status: "ready",
        })
        .select("id")
        .single();

      const rejectPayload = {
        artifactId: keepArtifact!.id,
        reason: "Temporary summary may no longer be needed",
      };
      const rejectHash = computeCanonicalApprovalHash({
        ownerId,
        runId: rejectRun!.id,
        protectedAction: "delete_artifact",
        targetResource: keepArtifact!.id,
        canonicalPayload: rejectPayload,
      });

      const { data: rejectApproval } = await admin!
        .from("approvals")
        .insert({
          owner_id: ownerId,
          run_id: rejectRun!.id,
          protected_action: "delete_artifact",
          target_resource: keepArtifact!.id,
          action_payload: rejectPayload,
          action_hash: rejectHash,
          status: "pending",
          expires_at: new Date(Date.now() + 900_000).toISOString(),
          idempotency_key: `e2e-rej-${rejectRun!.id}`,
        })
        .select("id")
        .single();

      await admin!.from("checkpoints").insert({
        run_id: rejectRun!.id,
        checkpoint_sequence: 1,
        completed_step_index: 2,
        execution_state: "awaiting_approval",
        harness_config: baseHarnessConfig,
        task_state: {
          analysis: null,
          plan: {
            objective: "Review draft summary and request cleanup if obsolete",
            steps: [
              { id: "s1", title: "Generate draft report", expectedTools: ["generate_report"] },
            ],
          },
          observations: [{ stepSequence: 1, actionName: "generate_report", status: "completed", summary: "Draft generated." }],
          userInputs: [],
          pendingQuestion: null,
          pendingApproval: {
            approvalId: rejectApproval!.id,
            toolId: "delete_artifact",
            targetResource: keepArtifact!.id,
            summary: `Protected action delete_artifact on keep-draft-summary.md requires explicit authorization.`,
            requestedAt: new Date().toISOString(),
          },
          generatedArtifactIds: [keepArtifact!.id],
          rejectedApprovalHashes: [],
          lastCompletionRejectionReason: null,
        },
      });

      await admin!.from("run_events").insert([
        { run_id: rejectRun!.id, event_sequence: 1, event_type: "run_created", message: "Run created.", metadata: {} },
        {
          run_id: rejectRun!.id,
          event_sequence: 2,
          event_type: "approval_requested",
          message: "Approval requested for delete_artifact on keep-draft-summary.md.",
          metadata: { approvalId: rejectApproval!.id },
        },
      ]);

      // --- Fixture Run B: Separate disposable artifact to Accept & permanently delete ---
      const { data: approveRun } = await admin!
        .from("runs")
        .insert({
          owner_id: ownerId,
          agent_id: agentId,
          agent_definition_snapshot: agentRow,
          user_request: "Clean up obsolete scratch draft file after review",
          status: "awaiting_approval",
          current_stage: "evaluating",
          harness_config: baseHarnessConfig,
          harness_config_version: 1,
          total_steps: 2,
          total_tokens: 750,
          total_tool_calls: 1,
        })
        .select("id")
        .single();

      const disposableBytes = new TextEncoder().encode("# Disposable\nSafe to remove.");
      const disposableStoragePath = `owners/${ownerId}/runs/${approveRun!.id}/inv-disposable.md`;
      await admin!.storage
        .from("artifacts")
        .upload(disposableStoragePath, disposableBytes, { contentType: "text/markdown" });
      createdStoragePaths.push(disposableStoragePath);

      const { data: disposableArtifact } = await admin!
        .from("artifacts")
        .insert({
          owner_id: ownerId,
          run_id: approveRun!.id,
          file_name: "disposable-obsolete.md",
          file_format: "md",
          mime_type: "text/markdown",
          storage_reference: disposableStoragePath,
          file_size: disposableBytes.byteLength,
          status: "ready",
        })
        .select("id")
        .single();

      const approvePayload = {
        artifactId: disposableArtifact!.id,
        reason: "Confirmed obsolete draft ready for permanent cleanup",
      };
      const approveHash = computeCanonicalApprovalHash({
        ownerId,
        runId: approveRun!.id,
        protectedAction: "delete_artifact",
        targetResource: disposableArtifact!.id,
        canonicalPayload: approvePayload,
      });

      const { data: approveApproval } = await admin!
        .from("approvals")
        .insert({
          owner_id: ownerId,
          run_id: approveRun!.id,
          protected_action: "delete_artifact",
          target_resource: disposableArtifact!.id,
          action_payload: approvePayload,
          action_hash: approveHash,
          status: "pending",
          expires_at: new Date(Date.now() + 900_000).toISOString(),
          idempotency_key: `e2e-app-${approveRun!.id}`,
        })
        .select("id")
        .single();

      await admin!.from("checkpoints").insert({
        run_id: approveRun!.id,
        checkpoint_sequence: 1,
        completed_step_index: 2,
        execution_state: "awaiting_approval",
        harness_config: baseHarnessConfig,
        task_state: {
          analysis: null,
          plan: null,
          observations: [],
          userInputs: [],
          pendingQuestion: null,
          pendingApproval: {
            approvalId: approveApproval!.id,
            toolId: "delete_artifact",
            targetResource: disposableArtifact!.id,
            summary: "Requires confirmation to permanently delete disposable-obsolete.md.",
            requestedAt: new Date().toISOString(),
          },
          generatedArtifactIds: [disposableArtifact!.id],
          rejectedApprovalHashes: [],
          lastCompletionRejectionReason: null,
        },
      });

      // --- Fixture Run C: Completed 3-sheet Scholarship Discovery Excel Workbook ---
      const { data: xlsxRun } = await admin!
        .from("runs")
        .insert({
          owner_id: ownerId,
          agent_id: agentId,
          agent_definition_snapshot: {
            ...agentRow,
            name: "Original Snapshot Scholarship Run",
            output_format: { type: "spreadsheet" },
          },
          user_request: "Discover 2026 STEM scholarships and generate 3-sheet workbook",
          status: "completed",
          current_stage: "finalizing",
          harness_config: { ...baseHarnessConfig, version: 3 },
          harness_config_version: 3,
          total_steps: 4,
          total_tokens: 3450,
          total_tool_calls: 3,
          started_at: new Date(Date.now() - 15_000).toISOString(),
          completed_at: new Date().toISOString(),
        })
        .select("id")
        .single();

      const wb = new ExcelJS.Workbook();
      const s1 = wb.addWorksheet("Scholarship Shortlist");
      s1.addRow(["Scholarship Name", "Provider", "Eligibility Status"]);
      s1.addRow(["Namo Saraswati Yojana", "Gujarat Government", "eligible"]);
      wb.addWorksheet("Eligibility Analysis").addRow(["Scholarship Name", "Match Status"]);
      wb.addWorksheet("Sources & Verification").addRow(["Source URL", "Verification Status"]);
      const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
      const xlsxStoragePath = `owners/${ownerId}/runs/${xlsxRun!.id}/inv-scholarship.xlsx`;
      await admin!.storage
        .from("artifacts")
        .upload(xlsxStoragePath, xlsxBuf, {
          contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
      createdStoragePaths.push(xlsxStoragePath);

      await admin!.from("artifacts").insert({
        owner_id: ownerId,
        run_id: xlsxRun!.id,
        file_name: "scholarship-discovery-results.xlsx",
        file_format: "xlsx",
        mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        storage_reference: xlsxStoragePath,
        file_size: xlsxBuf.byteLength,
        status: "ready",
      });

      await admin!.from("run_events").insert([
        { run_id: xlsxRun!.id, event_sequence: 1, event_type: "run_created", message: "Historical run started.", metadata: {} },
        { run_id: xlsxRun!.id, event_sequence: 2, event_type: "run_completed", message: "Completed 3-sheet workbook.", metadata: {} },
      ]);

      // Mutate current agent name AFTER xlsxRun snapshot creation to verify snapshot immutability!
      await admin!
        .from("agents")
        .update({ name: "Mutated Later Agent Title" })
        .eq("id", agentId);

      // ===== SCENARIO A & D: Reject approval preserves artifact + real Markdown Download =====
      await page.goto(`/workspace/${agentId}?runId=${rejectRun!.id}`);
      await expect(page.getByText("Human Authorization Required")).toBeVisible();
      await expect(page.getByText("keep-draft-summary.md").first()).toBeVisible();

      if (CAPTURE_DIR) {
        await page.screenshot({
          path: path.join(CAPTURE_DIR, "cp13-pending-approval-desktop.png"),
          caret: "initial",
        });
      }

      // Capture /decision response synchronously so /advance never races or overwrites feedback
      let capturedRejectRun: Record<string, unknown> | null = null;
      await page.route(`**/api/runs/${rejectRun!.id}/advance`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            outcome: "paused",
            message: "Approval rejected — target artifact preserved.",
            run: capturedRejectRun
              ? { ...capturedRejectRun, status: "paused" }
              : { id: rejectRun!.id, status: "paused" },
          }),
        });
      });

      const rejectDecisionPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/runs/${rejectRun!.id}/approvals/${rejectApproval!.id}/decision`) &&
          res.request().method() === "POST"
      );
      await page.getByLabel("Decision Note (Optional)").fill("Retain draft report for verification.");
      await page.getByRole("button", { name: "Reject" }).click();
      const rejectDecisionRes = await rejectDecisionPromise;
      capturedRejectRun = ((await rejectDecisionRes.json()) as { run: Record<string, unknown> }).run;
      await expect(page.getByText(/Approval rejected/i).first()).toBeVisible({ timeout: 15_000 });
      await page.unroute(`**/api/runs/${rejectRun!.id}/advance`);

      // Verify Verify tab -> Approval Audit Trail reflects rejection + reload preserves keep-draft-summary.md!
      await page.reload();
      await page.getByRole("tab", { name: "Verify" }).click();
      await expect(page.getByText("Approval Audit Trail")).toBeVisible();
      await expect(page.getByText("Rejected").first()).toBeVisible();

      // Scenario D: Real Markdown download on keep-draft-summary.md
      const mdDownloadPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download Markdown" }).click();
      const mdDownload = await mdDownloadPromise;
      expect(mdDownload.suggestedFilename()).toBe("keep-draft-summary.md");
      const mdPath = await mdDownload.path();
      expect(mdPath).toBeTruthy();
      expect(fs.readFileSync(mdPath!, "utf8")).toContain("Verified reference summary kept intact");

      // ===== SCENARIO B: Confirmation Dialog focus/escape safety + Explicit Approved Deletion =====
      await page.goto(`/workspace/${agentId}?runId=${approveRun!.id}`);
      await expect(page.getByText("Human Authorization Required")).toBeVisible();
      await expect(page.getByText("disposable-obsolete.md").first()).toBeVisible();

      // Keyboard Escape / Cancel preserves disposable artifact & restores focus to opener
      const reviewBtn = page.getByRole("button", { name: "Review and Approve" });
      await reviewBtn.click();
      await expect(
        page.getByRole("heading", { name: "Confirm Permanent Artifact Deletion" })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Cancel (Keep Artifact)" })
      ).toBeFocused();

      if (CAPTURE_DIR) {
        await page.waitForTimeout(150);
        await page.screenshot({
          path: path.join(CAPTURE_DIR, "cp13-confirm-dialog-desktop.png"),
          caret: "initial",
        });
      }

      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("heading", { name: "Confirm Permanent Artifact Deletion" })
      ).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Download Markdown" })).toBeVisible();

      // Confirm deletion cleanly (capture /decision synchronously before fulfilling /advance cleanly)
      let capturedApproveRun: Record<string, unknown> | null = null;
      await page.route(`**/api/runs/${approveRun!.id}/advance`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            outcome: "paused",
            message: "Approved deletion completed — artifact removed and unavailable for download.",
            run: capturedApproveRun
              ? { ...capturedApproveRun, status: "paused" }
              : { id: approveRun!.id, status: "paused" },
          }),
        });
      });

      const approveDecisionPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/runs/${approveRun!.id}/approvals/${approveApproval!.id}/decision`) &&
          res.request().method() === "POST"
      );
      await reviewBtn.click();
      await page.getByRole("button", { name: "Confirm Permanent Deletion" }).click();
      const approveDecisionRes = await approveDecisionPromise;
      capturedApproveRun = ((await approveDecisionRes.json()) as { run: Record<string, unknown> }).run;

      // Verify genuine deletion outcome, unavailable download state, and Verify tab audit trail
      await expect(
        page.getByText(/Removed from private storage after explicit user approval/i)
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Deleted").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Download Markdown" })).toHaveCount(0);
      await page.getByRole("tab", { name: "Verify" }).click();
      await expect(page.getByText(/Approved deletion completed/i).first()).toBeVisible();
      await page.unroute(`**/api/runs/${approveRun!.id}/advance`);

      // Replay blocked cleanly at API (409)
      const replayRes = await page.request.post(
        `/api/runs/${approveRun!.id}/approvals/${approveApproval!.id}/decision`,
        {
          headers: { Origin: "http://localhost:3000" },
          data: { decision: "approved" },
        }
      );
      expect(replayRes.status()).toBe(409);

      // Deleted artifact download blocked cleanly (410)
      const deletedDlRes = await page.request.get(
        `/api/artifacts/${disposableArtifact!.id}/download`
      );
      expect(deletedDlRes.status()).toBe(410);

      // ===== SCENARIO C: Real ExcelJS 3-Sheet Workbook Download =====
      await page.goto(`/workspace/${agentId}?runId=${xlsxRun!.id}`);
      await expect(page.getByRole("heading", { name: "Run Summary" })).toBeVisible();

      const xlsxDownloadPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download Excel" }).click();
      const xlsxDownload = await xlsxDownloadPromise;
      expect(xlsxDownload.suggestedFilename()).toBe("scholarship-discovery-results.xlsx");
      const xlsxPath = await xlsxDownload.path();
      expect(xlsxPath).toBeTruthy();

      const wbLoaded = new ExcelJS.Workbook();
      await wbLoaded.xlsx.readFile(xlsxPath!);
      expect(wbLoaded.worksheets.map((ws) => ws.name)).toEqual([
        "Scholarship Shortlist",
        "Eligibility Analysis",
        "Sources & Verification",
      ]);
      expect(
        wbLoaded.getWorksheet("Scholarship Shortlist")?.getRow(2).values
      ).toContain("Namo Saraswati Yojana");

      // ===== SCENARIO E: Persistent Run History, Filters, Dashboard & Immutable Snapshots =====
      await page.goto("/history");
      await expect(page.getByRole("heading", { name: "Run History", level: 1 })).toBeVisible();
      // Preserved snapshot agent name from xlsxRun!
      await expect(
        page.getByRole("cell", { name: "Original Snapshot Scholarship Run", exact: true })
      ).toBeVisible();

      if (CAPTURE_DIR) {
        await page.screenshot({
          path: path.join(CAPTURE_DIR, "cp13-history-desktop.png"),
          caret: "initial",
        });
      }

      await page.getByLabel("Search Agent or Objective").fill("STEM scholarships");
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(
        page.getByText("Discover 2026 STEM scholarships and generate 3-sheet workbook")
      ).toBeVisible();

      await page.getByRole("link", { name: "Open Run" }).first().click();
      await page.waitForURL(new RegExp(`/workspace/${agentId}\\?runId=${xlsxRun!.id}`));
      await expect(page.getByText("Completed 3-sheet workbook.").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Download Excel" })).toBeVisible();

      // Check Dashboard recent activity linking to /history and /workspace/[id]?runId=...
      await page.goto("/dashboard");
      await expect(page.getByRole("link", { name: "View History" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Open Run" }).first()).toBeVisible();

      // ===== SCENARIO F: Cross-Session Security & Responsive Mobile / Tablet Layouts =====
      await pageB.goto("/history");
      await expect(pageB.getByText("Original Snapshot Scholarship Run")).toHaveCount(0);

      const foreignApprovals = await pageB.request.get(`/api/runs/${rejectRun!.id}/approvals`);
      expect(foreignApprovals.status()).toBe(404);

      const foreignDecision = await pageB.request.post(
        `/api/runs/${rejectRun!.id}/approvals/${rejectApproval!.id}/decision`,
        {
          headers: { Origin: "http://localhost:3000" },
          data: { decision: "approved" },
        }
      );
      expect(foreignDecision.status()).toBe(404);

      const foreignDownload = await pageB.request.get(
        `/api/artifacts/${keepArtifact!.id}/download`
      );
      expect(foreignDownload.status()).toBe(404);

      // Mobile 390x844 overflow check on History + Workspace Approval view (Context A & Context B)
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/history");
      await expect(page.getByRole("heading", { name: "Run History", level: 1 })).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1
        )
      ).toBe(true);
      if (CAPTURE_DIR) {
        await page.screenshot({
          path: path.join(CAPTURE_DIR, "cp13-history-mobile-390.png"),
          caret: "initial",
        });
      }

      // Tablet 768x1024 overflow check
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto(`/workspace/${agentId}?runId=${rejectRun!.id}`);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1
        )
      ).toBe(true);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
