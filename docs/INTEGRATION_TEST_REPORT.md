# Integration Test & Quality Assurance Report — Checkpoint 14

**Product:** Dynamic AI Agent Studio (`You define the agent. We make it reliable.`)  
**Event:** Edvinci AI Hackathon 2026 — Problem Statement PS-04  
**Date:** 2026-12-13  
**Production URL:** `https://dynamic-agent-studio.vercel.app`  
**Verified Release Commit (QA Fixes Code/Tests):** `67ccbdccff7a90a1d361add922e32b1283da2a22` (Vercel deployment `dpl_55m13whoLTRzeC19sJfes7vA3bZH`, `READY`)

---

## 1. Test Environments

| Environment | Purpose | Runtime | External Providers / Backing Services |
| --- | --- | --- | --- |
| **Local Unit & Evaluation Runner** | Deterministic logic, schemas, harness adaptation, recovery, verification, safety, scholarship completion regressions | Node.js `v26.13.0`, Vitest `5.1.2` | In-memory Supabase store & controlled fixture AI/Tavily mocks |
| **Local Supabase Integration Suite** | Database RPCs, signed cookies, private Storage, API route handlers, RLS & concurrency | Node.js `v26.13.0`, Vitest integration config | Live Supabase PostgreSQL (`vtmquogjvkiiobtzoijc`) + private `artifacts` bucket; fixture AI/Tavily |
| **Local Production UI & Browser E2E** | App routing, SSR `<Suspense>`, Focus/a11y, Base UI controls, real file downloads, mobile/desktop viewports | Next.js `16.5.1` Turbopack (`next start`), Chromium Playwright `1.66.0` | Live Supabase PostgreSQL & private Storage; mocked `/api/runs/*` advance only in approval/terminal E2E fixtures where testing approval mechanics |
| **Clean Detached Git Worktree** | Verify release build independence from unstaged local workspace files (`.env.example`, `components.json`, `src/lib/{client,middleware,server}.ts`) | Node.js `v26.13.0`, `npm ci` + `next build` + `tsc` + `eslint` | Zero local `.env.local` or uncommitted files |
| **Vercel Production (`dynamic-agent-studio.vercel.app`)** | End-to-end real-world execution of custom Studio agents and Scholarship Discovery template + two-session security checks | Vercel Serverless Node.js `24.x` (`package.json` `engines.node = "24.x"`) | Live `@google/genai` (`gemini-3.5-flash-lite`), live Tavily Search/Extract, live Supabase PostgreSQL & private Storage |

---

## 2. Defect Register & Resolutions

| ID | Severity | Defect Summary | Root Cause | Resolution & Regression Test | Status |
| --- | --- | --- | --- | --- | --- |
| **DEF-14-01** | **P0** | Scholarship runs requesting specific numbers of verified currently open opportunities (or verified open matches) could report `completed` after discovering only 1 open match or `requires_review`/`unknown` deadlines, or if `Eligibility Analysis`/`Sources & Verification` evidence was missing. Initial regex fix also misparsed `"Class 11"` as quantity `11`. | `verifyScholarshipDeliverable` did not receive `userRequest`, did not parse open-quantity goals (excluding academic grade numerals), did not validate per-row deadlines/eligibility/primary-webpage backing across all 3 worksheets, and `CoreAgentOrchestrator` kept spinning on exhausted completion-rejection loops. | Extended `verifyScholarshipDeliverable` (`extractScholarshipObjectiveRequirements`, 3-sheet & per-row deadline/eligibility/primary-source checks), synced `VerificationReport` criteria/status in `evaluateCompletionWithVerification`, and added safe `partially_completed` finalization on exhausted replans in `CoreAgentOrchestrator`. Added **Cases A–E** (`tests/unit/scholarship/completion-requirements.test.ts`, `6/6` passing) and verified live on production (`runId=f2e1e0ed-0115-4459-9a77-59e35f76f130`). | **Resolved & Verified** |
| **DEF-14-02** | **P2** | `npx tsc --noEmit` in a brand-new checkout fails with `Cannot find name 'LayoutProps'` on `src/app/(app)/layout.tsx` and `src/app/layout.tsx` before `next build` or `next typegen` creates `.next/types`. | Next.js 16 global route types (`LayoutProps`) are generated in `.next/types/` during `next build` / `next typegen`. | Documented & verified in clean worktree: running `npm run build` first (or `npx next typegen`) populates `.next/types`, after which `npm run typecheck` (`tsc --noEmit`) exits `0`. Non-blocking (`next build` handles typechecking automatically). | **Documented (Non-Blocking)** |
| **DEF-14-03** | **P2** | Rendered `npx impeccable detect --cdp 9222` on `/studio/new` and `/studio/[id]` at `1280×800` reports 1 advisory `[first-viewport-column-overflow]` on the long center editor column (`536%` vs `75%` sticky sidebars). | Intentional sticky 3-panel form composition (`StudioNavigation` + 10-section scrollable form + sticky `AgentSummary`). | Left untouched per scope freeze (`0px` horizontal overflow, `0` console errors, sticky summary stays accessible). | **Acknowledged (Intentional Layout)** |
| **QA-01** | **P0** | Pause left active runs stuck in `Running` (`cancellation_requested=true`, `"waiting for active operation to commit safely"`) with no `Resume` button even after step 1 committed and Workspace reloaded. | Normal `commitRunAdvance` paths (`call_tool`, `plan_created`, `plan_revised`, `completion_rejected`) did not re-check `cancellation_requested` before committing or reconcile concurrent pause-after-commit races / expired leases, earlier checks hardcoded `stopped`, and `useAgentRun` stopped polling while idle with `cancellationRequested=true`. | Added `resolveRequestedCancellationTargetForOwner` & `clearRunCancellationFlagForOwner` (`src/lib/database/runs.ts`), pre/post-commit pause/stop settlement + `reconcileStaleCancellationIfLeaseExpired` (`src/core/harness/orchestrator.ts`, `src/lib/runs/run-service.ts`), and 1.2s settlement polling (`src/hooks/use-agent-run.ts`). Added unit (`tests/unit/harness/qa-pause-and-completion-loop.test.ts`), E2E (`tests/e2e/qa-regressions.spec.ts`), and live prod verification (`pauseSettleMs=5967ms`). | **Resolved & Verified** |
| **QA-02** | **P1** | Secondary aggregator URL (`indiascholarships.in`) appeared in `Official URL` labeled `"Verified via primary source description"` / `"Educational Portal / Provider Description"`. | `AGGREGATOR_HOSTS` lacked Indian portal aggregators (`indiascholarships.in`, `scholardost.com`, etc.), `verifyScholarshipSourceAgainstEvidence` promoted unretrieved official URLs from body text, and columns merged `Official Application URL` vs `Research Source URL`. | Expanded aggregator detection & prevented secondary promotion (`src/core/scholarship/source-verifier.ts`), separated `Official Application URL` (`"Unknown"` unless verified official) from `Research Source URL` (`src/core/scholarship/{schemas,workbook-builder}.ts`, `instructions.ts`), and blocked secondary-labeled-official workbooks via `SCHOLARSHIP_SECONDARY_LABELED_OFFICIAL` (`verification-adapter.ts`). | **Resolved & Verified** |
| **QA-03** | **P1** | Reopening a previously visited run from `/history` rendered a stale `Running`/interrupted snapshot until manual browser reload. | Next.js Client Router Cache / `<Link>` prefetch served stale `/workspace/[id]?runId=...` state and `useAgentRun` initialized React state once without re-syncing on revisit. | Added freshness `key` on `<AgentWorkspace>` (`src/app/(app)/workspace/[id]/page.tsx`), `prefetch={false}` on dynamic workspace links (`history-row.tsx`, `recent-activity.tsx`), and non-auto-advancing `cache: "no-store"` sync on mount in `useAgentRun`. Verified via E2E (`qa-regressions.spec.ts`) & live `/history` reopen. | **Resolved & Verified** |
| **QA-04** | **P1** | Five consecutive `finish` proposals rejected on unchanged evidence over ~63s before concluding `partially_completed`. | `finish` rejections allowed repeated replans (`maxReplansPerRun=3`) even when zero new evidence, artifacts, or user inputs existed. | Added `lastCompletionRejectionState` SHA-256 fingerprint tracking (`src/core/harness/{types,orchestrator}.ts`) allowing at most 1 replan per unchanged state (0 when search+webpage budgets exhausted) before clean `partially_completed` finalization. Verified in unit (`qa-pause-and-completion-loop.test.ts`) & live production (`completionRejectedCount=3`, 1 replan pair). | **Resolved & Verified** |
| **QA-05** | **P1** | Arbitrary model-invented `"85%"` `Match Score` implied acceptance probability despite missing income/deadlines. | `Match Score` header/value allowed `%` framing without clarifying sorting-rank semantics. | Renamed column to `Relevance Rank (0-100)` as an integer score with explicit sorting-only explanation (`schemas.ts`, `ranking-engine.ts`, `workbook-builder.ts`) and rejected `%` scores via `SCHOLARSHIP_INVENTED_PERCENTAGE_SCORE` (`verification-adapter.ts`). | **Resolved & Verified** |

---

## 3. Execution & Integration Matrix

| Suite / Check | Scope | Method / Environment | Result | Details |
| --- | --- | --- | --- | --- |
| **Lint (`npm run lint`)** | ESLint across workspace & clean worktree | Static CLI (`eslint`) | **PASS (`0` errors)** | Verified on both workspace and clean detached worktree |
| **Typecheck (`npm run typecheck`)** | Strict TypeScript (`tsc --noEmit`) | Static CLI (`typescript`) | **PASS (`0` errors)** | Verified across `src/` and all test suites |
| **Unit Suite (`npm run test`)** | Providers, Tools, Harness, Context, Intelligence, Recovery, Governor, Safety, Approvals, Scholarship (Cases A–E, QA-01–05), Studio, Runs | Vitest (`32` files) | **PASS (`159/159`)** | Includes `tests/unit/harness/qa-pause-and-completion-loop.test.ts` (`3/3`) and QA-02/05 tests (`6/6`) |
| **Controlled Evaluations (`npm run test:evaluation`)** | Basic vs Dynamic (1–8), Recovery (`R01–R08`), Verification & Safety (`V01–V06`, `S01–S06`), Scholarship (`T01–T10`) | Vitest eval config (`1` file, `11` test blocks) | **PASS (`11/11`)** | Verified `4.93s` execution |
| **Database Integration (`test:integration`)** | 8 tables, owner isolation, FK integrity, unique sequences, snapshots, RLS denial | Live Supabase PostgreSQL | **PASS (`2/2`)** | Verified `2.62s` |
| **Private Storage & Tools (`test:integration:artifacts`)** | XLSX/Markdown upload, ExcelJS verification, duplicate idempotency, unapproved `delete_artifact` block | Live Supabase Storage + PG | **PASS (`1/1`)** | Verified `5.41s` |
| **Orchestrator (`test:integration:orchestrator`)** | Atomic lease/commit RPCs, planning, bounded execution, artifact storage | Live Supabase + fixture AI | **PASS (`1/1`)** | Verified `10.78s` |
| **Recovery & Governor (`test:integration:recovery`)** | Crash reconciliation (`C`/`D`), expired leases, concurrent window quotas, pause/resume | Live Supabase | **PASS (`1/1`)** | Verified `11.64s` |
| **Verification & Safety (`test:integration:verification-safety`)** | Claim checks, `delete_artifact` approval gate, rejection, exact execution, replay block, cross-owner | Live Supabase + Storage | **PASS (`1/1`)** | Verified `15.30s` |
| **Scholarship Pipeline (`test:integration:scholarship`)** | Template instantiation, dedup/ranking, injection immunity, premature finish rejection, 3-sheet XLSX | Live Supabase + fixture Tavily/AI | **PASS (`1/1`)** | Verified `18.32s` |
| **Agent Studio (`test:integration:agent-studio`)** | Custom agent CRUD, optimistic `409` concurrency, privileged key block, snapshot immutability | Live Supabase | **PASS (`1/1`)** | Verified `2.84s` |
| **Run Workspace (`test:integration:run-workspace`)** | `/api/runs*` lifecycle, idempotency, owner `404`, concurrency, pause/resume/stop, DTO masking | Live Supabase | **PASS (`1/1`)** | Verified `15.90s` |
| **Approvals, Downloads & History (`test:integration:approvals-artifacts-history`)** | Decision API, rejection vs deletion, `409`/`410`, XLSX & MD exact byte download, History snapshots | Live Supabase + Storage | **PASS (`1/1`)** | Verified `17.00s` |
| **Production Build (`npm run build`)** | Full Turbopack build across all 17 app & API routes | Next.js `16.5.1` | **PASS (`17/17` routes)** | Verified on latest QA-fix commit (`67ccbdc`) |
| **Playwright E2E (`npm run test:e2e`)** | Landing, Studio, Scholarship template, Workspace, Controls, Pause/Resume & History freshness, Approvals, XLSX/MD downloads, Security, Viewports | Chromium headless (`12` specs) | **PASS (`12/12`, `55.2s`)** | Includes `tests/e2e/qa-regressions.spec.ts` (`QA-01` & `QA-03`); zero console/page/hydration errors |
| **Impeccable & Responsive Sweep** | All `9` routes × `4` viewports (`1440×900`, `1280×800`, `768×1024`, `390×844`) | `npx impeccable detect src/` + CDP | **PASS** | `src/` (`276` files) exit `0`; `36/36` route×viewports `0px` horizontal overflow, `0` broken links, `0` console/page errors; 1 `P2` sticky-column advisory on `/studio/*` |

---

## 4. Live Production Execution Results (`https://dynamic-agent-studio.vercel.app`)

Verified directly through Chromium UI interactions against Vercel deployment `dpl_GGVbjfYzTPT6bGUzyDPhVmXWAWoD` (Commit `3038a0a`):

### Workflow B — Zero-Code Custom Agent (`Course Research Assistant`)
- **Creation & Persistence:** Created entirely through `/studio/new` (`Name: Course Research Assistant`, tools: `read_knowledge`, `web_search`, `read_webpage`, `generate_spreadsheet`, skills: `web_research`, `spreadsheet_generation`, output: `spreadsheet`); reloaded `/agents` cleanly and launched `/workspace/802166ab-aee7-4d92-a99e-a80bdc703abe`.
- **Objective:** *"Find and compare two beginner-friendly JavaScript courses. Include relevant course information and supporting source links in an Excel workbook."*
- **Observed Telemetry (`runId: 61ff7888-9a20-4aa2-8749-9c0bcdb43acc`):**
  - **Final Status:** `completed` (`71,404 ms` end-to-end browser duration)
  - **Resource Usage:** `3` executed steps, `3` logical tool calls (`1` `web_search`, `1` `read_webpage`, `1` `generate_spreadsheet`), `7` logical model calls (`10` physical attempts), `11,302` total tokens (`10,283` input / `1,019` output).
  - **Evidence & Deliverable:** `6` evidence records (`5` search extracts + `1` primary URL fetch); generated & downloaded `javascript_courses_comparison.xlsx` (`7,116` bytes), parsed via ExcelJS verifying `Course Comparison` sheet with `Fork JavaScript - Self Paced` (GeeksforGeeks) and `JavaScript for Beginners: Your Guide to Learning to Code` (Code Platoon) + source links.
  - **Workspace & History:** Verified `Config`, `Intel`, `Usage`, `Verify` Inspector tabs and reopened run cleanly via `/history` with `0` console/page errors.

### Workflow A — Flagship Scholarship Discovery Agent
- **Creation & Persistence:** Entered from `/` → `/dashboard` → `/templates` → `/templates/scholarship-discovery`; clicked **Load Sample Profile**, updated **Score / GPA** to `91%`, saved (`agentId: aa3d6535-2c08-418e-b1ee-d0dbd38e62d4`), verified in `/agents`, and opened `/workspace/aa3d6535-2c08-418e-b1ee-d0dbd38e62d4`.
- **Objective:** *"Find two verified currently open scholarships for my Class 11 Science Gujarat profile. Verify application deadlines, eligibility requirements, benefits, and official application links from primary sources, and generate the 3-sheet Excel comparison workbook."*
- **Observed Telemetry (`runId: f2e1e0ed-0115-4459-9a77-59e35f76f130`):**
  - **Final Status:** `partially_completed` (`126,338 ms` end-to-end browser duration) — **exact proof of DEF-14-01 fix working in production**.
  - **Resource Usage & Intelligence:** `10` executed steps, `5` logical tool calls (`1` `web_search`, `2` `read_webpage`, workbook generation), `16` logical model calls (`19` physical attempts), `48,829` total tokens (`44,634` input / `4,195` output), **`3` bounded replans (`plan_revised`)**, **`4` loop detections (`loop_detected`)**.
  - **Discovered Results & Honesty Audit:** Retrieved `Namo Saraswati Vigyan Sadhna Yojana` (`Deadline: Unknown / Continuous`, `Deadline Status: Open / Requires Review`, `potentially_eligible` — household income unknown) and `Tuition Sahay Yojana` (`Deadline: 30 September 2026`, `Closed`, `not_eligible` — SEBC category restriction & expired cycle). Because `0` opportunities verified **two distinct currently open eligible schemes**, the Verification Adapter rejected premature completion across bounded replans and exited cleanly as `partially_completed`.
  - **Workbook Download & Validation:** Downloaded `scholarship-discovery-results.xlsx` (`9,878` bytes) from the Workspace UI and validated all `3` required worksheets (`Scholarship Shortlist`, `Eligibility Analysis`, `Sources & Verification`) with ExcelJS (`3` rows each including headers), ISO timestamps, verbatim extracted excerpts, and `0` unsafe formulas; reopened cleanly from `/history` with `0` console/page errors.

### Production Security Checks (Two Isolated Sessions)
- Cross-owner `GET /api/agents/[id]`, `PATCH /api/agents/[id]`, `GET /api/runs/[id]`, `GET /api/runs/[id]/approvals`, `GET /api/artifacts/[artifactId]/download`: all returned **`404`**.
- Invalid cross-origin `POST /api/runs` (`Origin: https://evil.example`): returned **`403`**.
- Privileged payload tamper attempt (`executionMode: "basic"`): returned **`400`**.

### Independent QA Defect Resolution Live Retests (Deployment `dpl_55m13whoLTRzeC19sJfes7vA3bZH`, Commit `67ccbdc`)
- **Live Test A — Custom `Course Research Assistant` (`agentId: d03206f2-e0f8-4303-b1f0-47277e41322b`, `runId: 0a96c36a-10c1-48a8-a95b-ce51df8f417e`):**
  - Created via `/studio/new` UI and started task via `/workspace/[id]` UI.
  - Clicked **Pause Execution** while active -> settled cleanly to `status: "paused"` (`cancellationRequested: false`) in **`5,967 ms`** with `0` lingering *"waiting for active operation to commit safely"* alerts.
  - Reloaded Workspace -> **Resume Execution** remained visible; clicked **Resume Execution** -> resumed from checkpoint and reached **`completed`**.
  - Downloaded `javascript_courses_comparison.xlsx`; verified with ExcelJS (`Course Comparison` sheet comparing `Noble Desktop Free JavaScript Class` and `App Academy Open` with retrieved URLs).
- **Live Test B — Flagship `Scholarship Discovery Agent` (`agentId: db07953a-d728-4c8a-99ab-d80a931dbcc0`, `runId: de999c5c-71c5-4462-a966-1976eb4ce23d`):**
  - Instantiated Class 11 Science Gujarat sample profile (`Load Sample Profile`) and executed `"Find at least two suitable scholarship opportunities..."` (`113,620 ms`).
  - Bounded completion loop recorded `3` `completion_rejected` events and `1` bounded replan pair (`replan_requested` + `plan_revised`) before exiting cleanly as **`partially_completed`** with usable downloadable deliverable.
  - Tested **QA-03** live: navigated to `/history` and clicked `Open Run` in the **same browser tab** without reloading — Workspace immediately displayed terminal status and **Download Excel**.
  - Downloaded `scholarship-discovery-results.xlsx`; ExcelJS inspection verified 3 worksheets (`Scholarship Shortlist`, `Eligibility Analysis`, `Sources & Verification`) finding official Gujarat Government PDF `https://financedepartment.gujarat.gov.in/Documents/Bud-Eng_1378_2024-2-2_988.pdf` (`Namo Saraswati Vigyan Sadhna Yojana`, `Official Application URL: Unknown`, `Relevance Rank (0-100): 95`, `Financial Need Fit: Unknown (Household income not provided in student profile)`).

---

## 5. Evaluation Matrix (T01–T10 & Basic vs. Dynamic)

### Controlled Basic (A) vs. Dynamic (B) Outcomes (`vitest.evaluation.config.mts`)

| Scenario | Mode A (Basic) Status / Outcome | Mode B (Dynamic) Status / Outcome | Key Dynamic Harness Metric Observed |
| --- | --- | --- | --- |
| `1_simple_research` | `completed` (`2` tools, `5` model, `963` est. tokens) | `completed` (`2` tools, `5` model, `1,130` est. tokens, `3` config changes) | Parity on simple tasks; small overhead (`+167` est. tokens) reported honestly |
| `2_large_tool_output` | `completed` (`5` tools, `8` model, `2,498` est. tokens) | `completed` (`5` tools, `9` model, `1,836` est. tokens, `8` config changes, `1` replan) | Bounded context compaction reduced peak estimated prompt tokens (`2,498 -> 1,836`) |
| `3_repeated_failed_search` | `failed` (`4` repeated calls, `0` blocked, `no artifact`) | `completed` (`1` repeated, `1` blocked, `1` replan, artifact created) | LoopDetector + Adaptive Replanner recovered failed search within `726 ms` |
| `4_duplicate_source_read` | `partially_completed` (`4` repeated calls, `0` blocked, `no artifact`) | `completed` (`1` blocked, `1` replan, `9` config changes, artifact created) | Stopped duplicate source stalling and finished deliverable |
| `5_missing_context` | `completed` (`2` tools, `910` est. tokens) | `completed` (`2` tools, `892` est. tokens, `3` config changes) | Dynamic skill/tool activation for `read_knowledge` |
| `6_justified_capability_expansion` | `completed` (`1` tool, `4` model) | `completed` (`1` tool, `4` model, `2` config changes) | Expanded authorized deliverable tool without policy violation |
| `7_invalid_tool_arguments` | `completed` (`1` tool, `5` model) | `completed` (`1` tool, `5` model, `1` config change) | Normalized schema correction cleanly |
| `8_premature_completion_claim` | `completed` (`6` model) | `completed` (`7` model, `1` replan, `2` config changes) | Blocked premature finish and replanned before workbook generation |

### Scholarship Scenarios (T01–T10)

| ID | Scenario | Verification Method | Result | Evidence |
| --- | --- | --- | --- | --- |
| `T01` | Standard scholarship research profile | Controlled eval (`harness-evaluation.test.ts`) + Unit (`eligibility-and-deadlines.test.ts`) + Live prod run | **PASS** | Official Class 11 Gujarat merit fixture verified `eligible`/`open`; live prod discovered Gujarat schemes |
| `T02` | Different academic profile | Unit (`eligibility-and-deadlines.test.ts`, `profile-and-template.test.ts`) + Eval `T02`/`T04` + Playwright custom profile (`91%` / `Class 12`) | **PASS** | Level mismatch (`undergraduate` vs `Class 11`) classified `not_eligible`; custom edits persisted |
| `T03` | Missing academic or financial info | Unit (`eligibility-and-deadlines.test.ts`) + Eval `T03` + Playwright template toggle + Live prod Workflow A | **PASS** | Missing income produced `potentially_eligible` and `unknown`, never `0` |
| `T04` | Expired scholarship | Eval `T02` + Unit + Live prod Workflow A (`Tuition Sahay Yojana`) | **PASS** | Expired cycles classified `expired`/`Closed` below active schemes |
| `T05` | Unavailable source | Unit (`tools/research-tools.test.ts`, `dedup-ranking-workbook-verifier.test.ts`) + Eval `V04`/`V05` | **PASS** | Unretrieved URLs (`SCHOLARSHIP_UNRETRIEVED_URLS`) and snippet-only claims blocked |
| `T06` | Repeated unsuccessful search | Eval Scenario 3 (`dynamic`) + Unit (`orchestrator.test.ts`) + Live prod loop guard | **PASS** | `LoopDetector` blocked repeated failures and triggered `plan_revised` |
| `T07` | Oversized source context | Eval Scenario 2 + Unit (`context-engine.test.ts`) | **PASS** | Bounded `C0–C6` compaction with preserved truncation metadata |
| `T08` | Interrupted execution & recovery | Supabase Integration (`recovery`, `run-workspace`, `approvals-artifacts-history`) + Eval `R01–R08` | **PASS** | Checkpoints restored committed steps without duplicating tools/artifacts or resetting budgets |
| `T09` | Approval rejection & acceptance | Supabase Integration (`verification-safety`, `approvals-artifacts-history`) + Playwright E2E | **PASS** | Reject keeps artifact; confirmed delete removes object (`410` download) and blocks `409` replay |
| `T10` | Custom agent created & executed via Studio | Eval `T10` + Playwright Studio E2E + Live Vercel Production **Workflow B** (`Course Research Assistant`) | **PASS** | Created without code changes, executed on Gemini+Tavily+Dynamic Harness, downloaded valid `.xlsx` |

---

## 6. Known Remaining Limitations & Checkpoint 15 Readiness

- **Provider Latency & Availability Variance:** Live Gemini and Tavily response latencies (~70s–126s on Vercel multi-step runs) depend on external API health and free-tier quotas; runs pause safely (`paused`) with checkpoint preservation if transient quota limits occur.
- **Automated Semantic Limitation:** Deterministic verification validates primary-source retrieval, literal substring excerpt presence, date parsing, and workbook structure—it does not verify external third-party website truthfulness beyond retrieved evidence.
- **Unrelated Uncommitted Local Files:** `.env.example`, `components.json`, and `src/lib/{client,middleware,server}.ts` remain untouched outside Git commits; isolated release worktree (`3038a0a`) verified the clean codebase installs and compiles independently.
- **Unresolved P0 / P1 Defects:** **0 unresolved P0 release blockers**; **0 unresolved P1 high-priority defects**.

### Real-User Validation Plan (Prepared for Checkpoint 15)
1. **Reproducible Benchmark Task:** Instruct a participant to discover and compare **2 verified open merit/support scholarships** (or perform a structured scholarship eligibility assessment for their target level/state without entering personal Aadhaar/bank/address PII).
2. **Participant Inputs Required (Privacy-Safe):** Country, state/region, current education level (`Higher Secondary` / `Undergraduate` / `Postgraduate`), stream/major, optional approximate score & scale, optional household income bracket toggle (`Provided` / `Not provided`).
3. **Expected Deliverable:** Downloadable 3-sheet `scholarship-discovery-results.xlsx` (`Scholarship Shortlist`, `Eligibility Analysis`, `Sources & Verification`).
4. **Comparison Procedure:** Measure (a) **Manual Baseline** (browser search + reading official scholarship portals + compiling the same 3 comparison tables manually, recorded honestly during Checkpoint 15 without pre-filled durations) vs. (b) **Agent-Assisted Flow** (`/templates/scholarship-discovery` → `/workspace/[id]` → Inspect Evidence/Verify → Download `.xlsx`).
5. **Result-Quality Checklist:** Verify `>= 3` sheets present, zero fabricated URLs or invented income values, accurate expired vs open deadline tags, valid working download links, clear `partially_completed` honesty when fewer open matches exist, and zero cross-session leaks.


## Round 2 independent QA hardening — 13 December 2026 (in progress)

The independent Round 2 evaluation supersedes the earlier claim of zero unresolved release blockers. The supplied workbook cells confirm the one-of-two generic false completion and unsupported scholarship eligibility assertions. Shared objective/artifact/evidence checks, authoritative summaries, runtime scholarship workbook evaluation, and content-based completion progress guards are being hardened. The current deterministic suite records 207/207 unit tests and 11/11 evaluations passing; live database/storage suites have passing reruns. Frontend navigation/version fixes await the UI instruction paths the user elected to supply; the pre-existing navigation guard draft still blocks lint. No corrected revision has been committed, pushed, deployed, or production-retested. Checkpoint 15 human validation remains incomplete and Checkpoint 16 has not started.

See [the Round 2 working evaluation report](EVALUATION_REPORT.md) for exact cases, command results (including initial failures), preserved evidence hashes, loop metrics, and outstanding acceptance items. Earlier reports above remain historical records.


## Release packaging approved — 13 December 2026

The user subsequently requested committing and deploying the verified changes. This release packages the backend objective/evidence, summary, scholarship workbook, and completion-progress fixes. The unfinished navigation draft and historical-header presentation changes are excluded, together with unrelated environment/configuration/library files; R2-06/R2-08 presentation follow-ups remain open.

A separate Git checkout was installed from the unchanged lockfile and validated independently of those excluded working-tree changes. The release checkout passes full ESLint, typecheck after Next.js generated its route types, 209 unit tests, 11 evaluations, and the production build. The additional cases cover a standalone mandatory free-access clause and a mandatory condition inside a criterion beginning with “Prefer”. The full Playwright suite passed 12/12 in 45.9 seconds against `next start` with two workers and a 60-second test-runner timeout. The preceding dev-server rerun was interrupted after repeated Google Fonts network timeouts; no application limits or assertions were relaxed. Earlier command failures above remain historical evidence.

Selective staging contains 34 relevant source/test/documentation files, no dependency/lockfile changes, no credentials or private artifacts, and excludes all unfinished layout/navigation files. A credential-pattern scan found no matches. The original three QA evidence hashes remain unchanged. GitHub’s existing Vercel integration is the deployment mechanism; its status will be checked against the exact pushed commit. Full live production research workflows and Round 3 acceptance are separate from these release packaging checks and are not certified by this note.


## Verified deployment and bounded production attempts — 13 December 2026

Backend release commit `94f8d4c00b8520c818028a409aa52951fa1b2af4` was committed and pushed to `origin/main`. GitHub’s Vercel check reported success for that exact SHA: [deployment 7UMFRarj9panYu9kjJ921d7oz3cV](https://vercel.com/bhavsarmanya0701-2893s-projects/dynamic-agent-studio/7UMFRarj9panYu9kjJ921d7oz3cV). The production homepage returned HTTP 200 with the application identity. `/api/health` returned HTTP 200 and `healthy`, database `connected`, schema `ready`, at `2026-12-13T09:36:35.727Z`.

Two bounded workflows were then created through the actual production Studio/template UI in one fresh signed demo browser context, using normal permissions and no fixture injection or bypass:

| Workflow | Run ID | Observed outcome | Tool/model calls | Artifact/download |
| --- | --- | --- | --- | --- |
| Custom course research, two evidence-backed free beginner self-paced JavaScript results | e8fa6dd9-4e92-439a-bd5a-9ddc757b2c51 | `paused` after approximately 45.1s; AI provider service temporarily unavailable | 3 tool calls, 5 logical model calls | None generated; download not validated |
| Scholarship research, saved fictional Class 11 Science Gujarat profile, 90%, income unknown | 9117bb76-ed70-4c80-9122-225abd7d90e4 | `paused` after approximately 67.0s; AI provider service temporarily unavailable | 5 tool calls, 7 logical model calls | None generated; download not validated |

The scholarship attempt also recorded invalid model-proposed spreadsheet arguments (nested rules/rows supplied as strings), which were rejected by schema validation. Neither paused run was represented as completed. Both remain preserved for ordinary recovery; no repeated task restarts or artificial resource increases were used. These attempts do not establish live workbook correctness, and full Round 3 acceptance remains open. Private screenshots and execution JSON were kept outside the tracked release.

A final parsing review added a focused correction and regression: uppercase source/column labels such as `URLs` must not be inferred as additional research topic names. The updated deterministic suite passes 210/210 tests; release lint, build, and generated-type typecheck are checked independently of the unfinished local navigation draft. This follow-up changes shared requirement parsing and documents actual release evidence; it does not claim that provider-dependent end-to-end verification or pending R2-06/R2-08 UI work is complete.


## Round 2 integration & UI closure verification — 13 December 2026 (`e0300b7`)

After resolving Round 2 UI regressions (`R2-06` unsaved Studio navigation confirmation, `R2-08` historical snapshot version badge in Workspace header, commit `8db79ed`) and Gemini structured spreadsheet tool-formatting FSM overflow (`normalizeJsonSchemaNode` + `genericSpreadsheetInputSchema`, commit `e0300b7`), the complete automated verification suite ran against `e0300b7`:

| Verification Check | Command | Outcome & Count | Notes |
| --- | --- | --- | --- |
| Static Analysis | `npm run lint` | **PASS** (`0` errors, `0` warnings) | Clean ESLint across repo |
| Type Checking | `npm run typecheck` | **PASS** (`0` errors) | Full TypeScript verification |
| Unit & Regression Suite | `npm run test` | **PASS** (`35` files, `211/211` tests) | Covers `R2-01` (`32`), `R2-02`/`R2-05` (`12`), `R2-03` (`10`), `providers/schemas` (`5`) |
| Controlled Harness Eval | `npm run test:evaluation` | **PASS** (`1` file, `11/11` tests) | Covers Basic vs Dynamic (`8`), Recovery `R01–R08`, Verification/Safety, Scholarship `T01–T10` |
| Database Integration | `npm run test:integration` | **PASS** (`2/2` tests) | Schema health + owner isolation / RLS |
| Artifacts Integration | `npm run test:integration:artifacts` | **PASS** (`1/1` test) | Private storage + idempotency + approval block |
| Orchestrator Integration | `npm run test:integration:orchestrator` | **PASS** (`1/1` test) | Lease-protected orchestrator + ExcelJS |
| Recovery Integration | `npm run test:integration:recovery` | **PASS** (`1/1` test) | Checkpoint resume + expired lease reconciliation |
| Verification/Safety Integration | `npm run test:integration:verification-safety` | **PASS** (`1/1` test) | Claim checks + protected delete approval lifecycle |
| Scholarship Integration | `npm run test:integration:scholarship` | **PASS** (`1/1` test) | 3-sheet scholarship execution through shared harness |
| Agent Studio Integration | `npm run test:integration:agent-studio` | **PASS** (`1/1` test) | CRUD + optimistic concurrency + immutable snapshots |
| Run Workspace Integration | `npm run test:integration:run-workspace` | **PASS** (`1/1` test) | Lifecycle + pause/resume/stop + owner isolation |
| Approvals/History Integration | `npm run test:integration:approvals-artifacts-history` | **PASS** (`1/1` test) | Approval execute/reject + download + history reopen |
| Production Build | `npm run build` | **PASS** (`17/17` routes) | Next.js 16.5.1 Turbopack build |
| Playwright End-to-End | `npx playwright test --workers=2 --timeout=60000` | **PASS** (`13/13` specs in `59.8s`) | Includes `round2-ui-regressions.spec.ts` (`R2-06` + `R2-08`) and `qa-regressions.spec.ts` (`QA-01` + `QA-03`) |
| Design System Audit | `npx impeccable detect src/` | **PASS** (`279` files regex-scanned) | Static regex scan cleanly exited `0` (`0` findings) |

All prior Round 1 and Round 2 historical entries above are preserved verbatim. Checkpoint 15 human real-user validation remains pending.

---

## Round 3 hotfix verification — 13 December 2026

All nine deterministic Supabase integration suites were rerun and passed after the
Round 3 changes. Unit coverage is 36 files / 236 tests, evaluations 11/11,
Playwright 13/13, lint and typecheck exit 0, and the production build succeeds with
17 routes. The new `tests/unit/verification/round3-hotfix.test.ts` suite covers
objective boundaries, requirement extraction, eight knowledge-backed Markdown
cases and scholarship spreadsheet normalization. Live bounded runs and their run
identifiers are recorded in [ROUND3_HOTFIX_REPORT.md](ROUND3_HOTFIX_REPORT.md).
