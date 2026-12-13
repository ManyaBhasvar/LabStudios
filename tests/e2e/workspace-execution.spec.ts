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

const CAPTURE_DIR = process.env.CAPTURE_E2E_SCREENSHOTS_DIR?.trim() || null;

test.describe("Checkpoint 12 Agent Workspace & Dynamic Harness Inspector", () => {
  const createdAgentIds: string[] = [];

  test.afterAll(async () => {
    const admin = getTestSupabaseAdmin();
    if (!admin || createdAgentIds.length === 0) return;
    await admin.from("agents").delete().in("id", createdAgentIds);
  });

  test("opens Workspace from My Agents & Studio, validates composer, creates persisted run, enforces controls and security isolation across sessions", async ({
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const contextA = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const contextB = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    pageA.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    pageA.on("pageerror", (err) => pageErrors.push(err.message));

    try {
      // 1. Initialize Context A and create a saved custom Course Research Assistant agent via API
      await pageA.goto("/agents");
      await pageA.waitForLoadState("networkidle");

      const createAgentRes = await pageA.request.post("/api/agents", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          name: "Course Research Assistant",
          description: "Researches beginner JavaScript courses",
          instructions: "Compare introductory JS courses using reliable sources.",
          knowledgeNotes: "Prioritize beginner-friendly tutorials.",
          modelId: "gemini-3.5-flash-lite",
          enabledTools: [
            "read_knowledge",
            "web_search",
            "read_webpage",
            "generate_spreadsheet",
          ],
          enabledSkills: ["web_research", "spreadsheet_generation"],
          outputFormat: "spreadsheet",
          successCriteria: ["Include official course URLs"],
        },
      });
      expect(createAgentRes.status()).toBe(201);
      const createdBody = (await createAgentRes.json()) as {
        agent: { id: string };
      };
      const agentId = createdBody.agent.id;
      createdAgentIds.push(agentId);

      // 2. Open Workspace from /agents
      await pageA.reload();
      await expect(
        pageA.getByText("Course Research Assistant").first()
      ).toBeVisible();
      await pageA
        .getByRole("link", { name: "Open Workspace" })
        .first()
        .click();
      await pageA.waitForURL(new RegExp(`/workspace/${agentId}$`));

      await expect(
        pageA.getByRole("heading", {
          name: "Course Research Assistant",
          level: 1,
        })
      ).toBeVisible();
      await expect(
        pageA.getByRole("heading", { name: "Run Task in Dynamic Harness" })
      ).toBeVisible();
      await expect(
        pageA.getByRole("heading", { name: "Harness Inspector" })
      ).toBeVisible();

      if (CAPTURE_DIR) {
        await pageA.screenshot({
          path: path.join(CAPTURE_DIR, "workspace-composer-desktop-1440.png"),
          fullPage: true,
        });
      }

      // 3. Empty objective validation + starter suggestion populates without auto-submitting
      await pageA.getByRole("button", { name: "Run Task" }).click();
      await expect(
        pageA.locator("#workspace-objective-error")
      ).toContainText("at least 2 characters");

      await pageA
        .getByRole("button", { name: "Use Course Comparison Example" })
        .click();
      await expect(pageA.getByLabel(/Task Objective/i)).toHaveValue(
        /beginner-friendly JavaScript courses/i
      );
      // Still on Task Composer (did not auto-start!)
      await expect(pageA.getByRole("button", { name: "Run Task" })).toBeVisible();

      // 4. Create persisted run via real POST /api/runs + inspect real pause/stop + reload persistence
      // Test real /api/runs idempotency & privileged rejection directly too
      const privilegedRunAttempt = await pageA.request.post("/api/runs", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          agentId,
          objective: "Should reject basic harness",
          executionMode: "basic",
        },
      });
      expect(privilegedRunAttempt.status()).toBe(400);

      const submissionId = crypto.randomUUID();
      const firstRunCreate = await pageA.request.post("/api/runs", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          agentId,
          objective: "Find and compare beginner JavaScript courses",
          clientSubmissionId: submissionId,
        },
      });
      expect(firstRunCreate.status()).toBe(201);
      const runPayload = (await firstRunCreate.json()) as {
        deduplicated: boolean;
        run: { id: string };
      };
      const runId = runPayload.run.id;

      // Duplicate clientSubmissionId returns 200 without creating a duplicate run
      const dupRunCreate = await pageA.request.post("/api/runs", {
        headers: { Origin: "http://localhost:3000" },
        data: {
          agentId,
          objective: "Find and compare beginner JavaScript courses",
          clientSubmissionId: submissionId,
        },
      });
      expect(dupRunCreate.status()).toBe(200);
      const dupBody = (await dupRunCreate.json()) as {
        deduplicated: boolean;
        run: { id: string };
      };
      expect(dupBody.deduplicated).toBe(true);
      expect(dupBody.run.id).toBe(runId);

      // Navigate with ?runId= (auto-start does NOT trigger on load!)
      await pageA.goto(`/workspace/${agentId}?runId=${runId}`);
      await expect(
        pageA.getByText("Find and compare beginner JavaScript courses").first()
      ).toBeVisible();
      await expect(
        pageA.getByRole("heading", { name: "Harness Inspector" })
      ).toBeVisible();
      await expect(pageA.getByText("#01")).toBeVisible();
      await expect(pageA.getByText("run_created")).toBeVisible();
      await expect(pageA.getByText("harness_compiled")).toBeVisible();

      // Pause then Stop using real controls + confirmation modal
      // First hit under dev server lazily compiles /pause and /stop routes, so allow >5s.
      await pageA.getByRole("button", { name: "Pause Execution" }).click();
      await expect(
        pageA.getByText(/Execution Paused/i).first()
      ).toBeVisible({ timeout: 15_000 });

      await pageA.getByRole("button", { name: "Stop Run" }).click();
      await expect(
        pageA.getByRole("heading", { name: "Stop this agent run?" })
      ).toBeVisible();
      await pageA.getByRole("button", { name: "Confirm Stop Run" }).click();
      await expect(
        pageA.getByRole("heading", { name: "Run Summary" })
      ).toBeVisible({ timeout: 15_000 });

      // Reload confirms stopped state remains persisted and cannot resume
      await pageA.reload();
      await expect(
        pageA.getByRole("heading", { name: "Run Summary" })
      ).toBeVisible();
      await expect(
        pageA.getByRole("button", { name: "Resume Execution" })
      ).toHaveCount(0);

      // Check Inspector tabs keyboard/mouse switching
      await pageA.getByRole("tab", { name: "Intel" }).click();
      await expect(
        pageA.getByText("No execution loops or blocked action stalls detected.")
      ).toBeVisible();
      await pageA.getByRole("tab", { name: "Usage" }).click();
      await expect(pageA.getByText("Resource Governor")).toBeVisible();
      await pageA.getByRole("tab", { name: "Verify" }).click();
      await expect(pageA.getByText("Evidence Ledger")).toBeVisible();
      await expect(pageA.getByText("Safety Kernel")).toBeVisible();

      // 5. Cross-session isolation via Context B (also checks mobile 390x844 layout!)
      await pageB.emulateMedia({ reducedMotion: "reduce" });
      await pageB.goto("/dashboard");
      await pageB.waitForLoadState("networkidle");

      await pageB.goto(`/workspace/${agentId}`);
      await expect(
        pageB.getByRole("heading", { name: "Workspace not found" })
      ).toBeVisible();

      const crossRunGet = await pageB.request.get(`/api/runs/${runId}`);
      expect(crossRunGet.status()).toBe(404);

      const crossRunAdvance = await pageB.request.post(
        `/api/runs/${runId}/advance`,
        { headers: { Origin: "http://localhost:3000" } }
      );
      expect(crossRunAdvance.status()).toBe(404);

      const unauthRunPost = await request.post("/api/runs", {
        headers: { Origin: "http://localhost:3000" },
        data: { agentId, objective: "Unauthenticated call" },
      });
      expect(unauthRunPost.status()).toBe(401);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test("renders rich Workspace states (awaiting_input clarification via API, awaiting_approval, completed Inspector + mobile 390x844 tabs)", async ({
    browser,
  }) => {
    const admin = getTestSupabaseAdmin();
    test.skip(!admin, "Supabase admin credentials required for rich workspace E2E");

    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    let agentId: string | null = null;

    try {
      await page.goto("/agents");
      await page.waitForLoadState("networkidle");
      const cookies = await context.cookies();
      const sessionCookie = cookies.find((c) => c.name === "das_demo_session");
      expect(sessionCookie).toBeTruthy();
      const ownerId = extractOwnerIdFromCookieValue(sessionCookie!.value);
      expect(ownerId).toBeTruthy();

      // Create scholarship-configured test agent under browser owner
      const { data: agentRow, error: agentErr } = await admin!
        .from("agents")
        .insert({
          owner_id: ownerId,
          name: "Scholarship Discovery Agent",
          description: "Synthetic fixture UI inspection run",
          instructions: "Verify deadlines and build workbook",
          knowledge_context: { notes: "India Class 11 Science" },
          model_config: {
            provider: "gemini",
            modelId: "gemini-3.5-flash-lite",
          },
          enabled_tools: [
            "read_knowledge",
            "web_search",
            "read_webpage",
            "generate_spreadsheet",
          ],
          enabled_skills: [
            "web_research",
            "eligibility_matching",
            "spreadsheet_generation",
          ],
          output_format: { type: "spreadsheet" },
          success_criteria: ["Cite official URLs"],
          permissions: { allowDestructiveActions: false },
          template_id: "scholarship-discovery",
          definition_version: 1,
        })
        .select("*")
        .single();
      expect(agentErr).toBeNull();
      agentId = agentRow!.id as string;
      createdAgentIds.push(agentId);

      // Seed 3 persistent runs: awaiting_input, awaiting_approval, and completed with rich Inspector telemetry
      const baseHarnessConfig = {
        version: 2,
        executionMode: "automatic",
        strategy: "research_and_verify",
        executionStage: "verify",
        activeTools: ["read_webpage", "generate_spreadsheet"],
        activeSkills: ["eligibility_matching", "spreadsheet_generation"],
        contextPolicy: {
          targetTokens: 8000,
          maxOutputTokensReserve: 2048,
          retainRecentObservations: 5,
          compactionEnabled: true,
          protectOriginalObjective: true,
        },
        verificationRequirements: ["official_source_url"],
        adaptationPolicy: {
          loopDetectionEnabled: true,
          maxSameActionFailures: 2,
          replanningEnabled: true,
          maxReplansPerRun: 3,
        },
        protectedInvariants: {
          ownerId,
          originalObjectiveHash: "a".repeat(32),
          snapshotVersion: 1,
          allowDestructiveActions: false,
        },
      };

      const { data: inputRun } = await admin!
        .from("runs")
        .insert({
          owner_id: ownerId,
          agent_id: agentId,
          agent_definition_snapshot: agentRow,
          user_request: "Find STEM scholarships for my Gujarat profile",
          status: "awaiting_input",
          current_stage: "executing",
          harness_config: baseHarnessConfig,
          harness_config_version: 2,
          total_steps: 2,
          total_tokens: 940,
          total_tool_calls: 1,
          usage_counters: {
            stepsExecuted: 2,
            logicalToolCalls: 1,
            toolAttempts: 1,
            searchesUsed: 1,
            webpageReadsUsed: 0,
            modelCalls: 2,
            modelAttempts: 2,
            cumulativeToolDurationMs: 410,
            inputTokens: 700,
            outputTokens: 240,
            totalTokens: 940,
          },
        })
        .select("id")
        .single();

      await admin!.from("checkpoints").insert({
        run_id: inputRun!.id,
        checkpoint_sequence: 1,
        completed_step_index: 2,
        execution_state: "awaiting_input",
        harness_config: baseHarnessConfig,
        task_state: {
          analysis: null,
          plan: {
            objective: "Find STEM scholarships for my Gujarat profile",
            steps: [
              {
                id: "s1",
                title: "Search official Gujarat scholarship portals",
                expectedTools: ["web_search"],
              },
              {
                id: "s2",
                title: "Verify deadlines and build Excel sheet",
                expectedTools: ["generate_spreadsheet"],
              },
            ],
          },
          observations: [],
          userInputs: [],
          pendingQuestion: {
            question: "Should need-based schemes without published income caps remain included as needs-review?",
            requestedAt: new Date().toISOString(),
            stepSequence: 2,
          },
          pendingApproval: null,
          generatedArtifactIds: [],
          lastCompletionRejectionReason: null,
        },
      });

      const { data: approvalRun } = await admin!
        .from("runs")
        .insert({
          owner_id: ownerId,
          agent_id: agentId,
          agent_definition_snapshot: agentRow,
          user_request: "Clean up prior draft artifact before finalizing",
          status: "awaiting_approval",
          current_stage: "executing",
          harness_config: baseHarnessConfig,
          harness_config_version: 2,
        })
        .select("id")
        .single();

      await admin!.from("checkpoints").insert({
        run_id: approvalRun!.id,
        checkpoint_sequence: 1,
        completed_step_index: 1,
        execution_state: "awaiting_approval",
        harness_config: baseHarnessConfig,
        task_state: {
          analysis: null,
          plan: null,
          observations: [],
          userInputs: [],
          pendingQuestion: null,
          pendingApproval: {
            toolId: "delete_artifact",
            targetResource: "00000000-0000-4000-8000-000000000099",
            summary: "Requires human authorization before deleting artifact.",
            requestedAt: new Date().toISOString(),
          },
          generatedArtifactIds: [],
          lastCompletionRejectionReason: null,
        },
      });

      const { data: completedRun } = await admin!
        .from("runs")
        .insert({
          owner_id: ownerId,
          agent_id: agentId,
          agent_definition_snapshot: agentRow,
          user_request: "Verify scholarships and create workbook",
          status: "completed",
          current_stage: "finalizing",
          harness_config: baseHarnessConfig,
          harness_config_version: 2,
          total_steps: 4,
          total_tokens: 3420,
          total_tool_calls: 3,
          started_at: new Date(Date.now() - 12000).toISOString(),
          completed_at: new Date().toISOString(),
          usage_counters: {
            stepsExecuted: 4,
            logicalToolCalls: 3,
            toolAttempts: 3,
            searchesUsed: 1,
            webpageReadsUsed: 1,
            modelCalls: 4,
            modelAttempts: 4,
            cumulativeToolDurationMs: 2800,
            inputTokens: 2500,
            outputTokens: 920,
            totalTokens: 3420,
            totalArtifactBytes: 18432,
          },
          verification_report: {
            status: "verified",
            criteria: [
              {
                criterionId: "c1",
                description: "Cite official URLs",
                required: true,
                verificationMethod: "deterministic",
                evidenceReferences: [],
                status: "verified",
                reason: "Official URL extracted and recorded.",
              },
            ],
            claims: [],
            sources: [],
            artifacts: [],
            issues: [],
            counts: {
              requiredCriteriaEvaluated: 1,
              criteriaSatisfied: 1,
              criteriaFailed: 0,
              unverifiedCriteria: 0,
              claimsChecked: 1,
              unsupportedClaims: 0,
              sourcesRetrieved: 1,
              artifactsValidated: 1,
            },
            checkedAt: new Date().toISOString(),
          },
        })
        .select("id")
        .single();

      await admin!.from("run_events").insert([
        {
          run_id: completedRun!.id,
          event_sequence: 1,
          event_type: "run_created",
          message: "Run created.",
          metadata: {},
        },
        {
          run_id: completedRun!.id,
          event_sequence: 2,
          event_type: "harness_reconfigured",
          message: "Activated extraction & spreadsheet synthesis capabilities.",
          metadata: {
            previousVersion: 1,
            newVersion: 2,
            trigger: "evidence_acquired",
            changes: { activeTools: { before: ["web_search"], after: ["read_webpage", "generate_spreadsheet"] } },
          },
        },
        {
          run_id: completedRun!.id,
          event_sequence: 3,
          event_type: "context_optimized",
          message: "Context compacted safely.",
          metadata: {
            estimatedTokensBefore: 4200,
            estimatedTokensAfter: 3150,
            actualInputTokens: 2500,
            removedDuplicateObservations: 1,
            compactedObservationCount: 2,
            retainedObservationCount: 4,
            selectedEvidenceCount: 1,
          },
        },
        {
          run_id: completedRun!.id,
          event_sequence: 4,
          event_type: "run_completed",
          message: "Verified scholarship comparison workbook completed.",
          metadata: {},
        },
      ]);

      await admin!.from("evidence").insert({
        run_id: completedRun!.id,
        source_url: "https://scholarships.gov.in/",
        excerpt: "Merit-cum-means scholarship deadline verified for eligible students.",
        source_reference: { title: "National Scholarship Portal" },
        verification_method: "search_extract",
        verification_status: "verified",
        metadata: { category: "retrieved_source", truncated: false },
      });

      await admin!.from("artifacts").insert({
        owner_id: ownerId,
        run_id: completedRun!.id,
        file_name: "scholarship-discovery-results.xlsx",
        file_format: "xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        storage_reference: `owners/${ownerId}/runs/${completedRun!.id}/inv1-scholarship-discovery-results.xlsx`,
        file_size: 18432,
        status: "ready",
      });

      // A) Open awaiting_input run and answer via real /api/runs/[id]/input endpoint
      await page.goto(`/workspace/${agentId}?runId=${inputRun!.id}`);
      await expect(page.getByText(/Clarification Required/i)).toBeVisible();
      await page
        .getByLabel("Your Response")
        .fill("Yes, keep need-based schemes flagged for review.");
      // Capture /input response synchronously so /advance mock never races with unroute()
      let capturedInputRun: Record<string, unknown> | null = null;
      await page.route(`**/api/runs/${inputRun!.id}/advance`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            outcome: "paused",
            message: "Fixture pause after input verification.",
            run: capturedInputRun
              ? { ...capturedInputRun, status: "paused" }
              : { id: inputRun!.id, status: "paused" },
          }),
        });
      });
      const inputResponsePromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/runs/${inputRun!.id}/input`) &&
          res.request().method() === "POST"
      );
      await page.getByRole("button", { name: "Submit Clarification" }).click();
      const inputRes = await inputResponsePromise;
      const inputJson = (await inputRes.json()) as {
        run: Record<string, unknown>;
      };
      capturedInputRun = inputJson.run;
      await expect(
        page.getByText("input_received").first()
      ).toBeVisible({ timeout: 15_000 });
      await page.unroute(`**/api/runs/${inputRun!.id}/advance`);

      // B) Switch to awaiting_approval run via sidebar and confirm waiting barrier without bypass
      await page
        .getByRole("button", { name: /Clean up prior draft artifact/i })
        .click();
      await expect(
        page.getByText("Waiting for Human Approval")
      ).toBeVisible();
      await expect(
        page.getByText(/Auto-advancement has halted cleanly/i)
      ).toBeVisible();

      // C) Switch to completed run and inspect full Harness Inspector + Artifact Summary
      await page
        .getByRole("button", { name: /Verify scholarships and create workbook/i })
        .click();
      await expect(
        page.getByText("scholarship-discovery-results.xlsx")
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Download Excel" })
      ).toBeVisible();
      await expect(page.getByText("25%")).toBeVisible();
      await expect(page.getByText("v1 → v2")).toBeVisible();

      await page.getByRole("tab", { name: "Verify" }).click();
      await expect(
        page.getByText("National Scholarship Portal")
      ).toBeVisible();

      if (CAPTURE_DIR) {
        await page.screenshot({
          path: path.join(CAPTURE_DIR, "workspace-completed-desktop-1280.png"),
          fullPage: true,
        });
      }

      // D) Mobile 390x844 responsive check + drawer & tab switching
      await page.setViewportSize({ width: 390, height: 844 });
      const overflow390 = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      );
      expect(overflow390).toBe(true);
      await page
        .getByRole("tab", { name: "Harness Inspector" })
        .click();
      await expect(
        page.getByRole("heading", { name: "Harness Inspector" })
      ).toBeVisible();
      if (CAPTURE_DIR) {
        await page.screenshot({
          path: path.join(CAPTURE_DIR, "workspace-mobile-390.png"),
          fullPage: true,
        });
      }

      expect(consoleErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
