# Dynamic AI Agent Studio

> **You define the agent. We make it reliable.**

Built for **Edvinci AI Hackathon 2026** — **Problem Statement PS-04**: *Build an AI agent that finishes a real task for a real person.*

**Live Deployment:** https://dynamic-agent-studio.vercel.app

---

## Project Overview

**Dynamic AI Agent Studio** is a no-code platform for creating, customizing, saving, and running specialized AI agents powered by a shared, reliability-first execution harness. Rather than forcing users to pick manual plan or execution modes, the platform's harness is designed to determine its execution strategy automatically while handling context, recovery, checkpoints, and verification.

## Real-World Use Case and Judge Quickstart

### Who It Is Built For

The intended user is a Class 11 higher-secondary student in Gujarat, India, who needs to research educational scholarships without manually searching numerous websites and comparing complicated eligibility requirements.

Real human-participant validation has not yet been completed.

### The Task

Research potentially suitable scholarships, examine academic and financial eligibility, check application availability, identify official application links and generate an evidence-backed Excel comparison workbook.

### Sample Input

- Country: India
- State: Gujarat
- Class: 11
- Stream: Science
- Academic marks: 90%
- Household income: Unknown
- Scholarship preference: Merit-based scholarships and educational support

This is a fictional demonstration profile.

### Try It Yourself

1. Open https://dynamic-agent-studio.vercel.app
2. Navigate to Templates.
3. Select Scholarship Discovery Agent.
4. Load the sample student profile.
5. Review and save the configuration.
6. Open the Agent Workspace.
7. Submit the demonstration objective below.
8. Observe the execution plan, tool calls and progress.
9. Open the Dynamic Harness Inspector and inspect the Verify tab.
10. Download the generated Excel workbook.
11. Review the eligibility analysis, sources and unresolved requirements.

### Demonstration Objective

> Research at least two distinct scholarship opportunities potentially suitable for a Class 11 Science student in Gujarat, India, with 90% academic marks.
>
> Prioritize verified currently open applications. Examine eligibility requirements, benefits, application deadlines and official application links using retrieved supporting sources.
>
> Household income is unknown, so do not assume financial eligibility.
>
> Generate an Excel comparison workbook and clearly identify information that could not be verified.

### Measured Evaluation

| Measurement | Manual research | Agent-assisted research |
| --- | --- | --- |
| Human-participant timing | Not measured | Not measured |
| Comparable end-to-end task duration | Not measured | Not measured |
| Human-validated time savings | Not established | Not established |

An independent AI-assisted Round 3 production QA run took 2 minutes and 25 seconds and generated a downloadable scholarship workbook containing two tentative research leads, but zero verified currently open scholarships.

That historical run experienced a late objective-length validation failure, which was subsequently corrected.

This duration represents an observed execution time, not a successful task-completion benchmark or a human-validated time-saving measurement.

Subsequent local live testing verified that a 744-character objective could produce a useful workbook and correctly terminate as Partially Completed when no verified open opportunities were established.

Genuine manual-versus-agent human benchmarking remains pending.

Do not claim that this pending requirement has been fully satisfied.

---

## Core Product Pillars

1. **Dynamic AI Agent Studio** *(Implemented)*
   A no-code interface where users define, customize, persist, and inspect specialized AI agents without writing orchestration code (`/studio/new`, `/studio/[id]`, `/templates/scholarship-discovery`).
2. **Dynamic AI Harness** *(Implemented)*
   A shared two-loop execution system (`Decide -> Execute -> Observe` inner loop + `Monitor -> Evaluate -> Reconfigure -> Resume` outer adaptation loop) providing compiled versioned runtime configurations, layered adaptive context management (`C0`–`C6`), execution intelligence & loop prevention, bounded replanning, dynamic capability exposure, trusted runtime skills, persistent checkpoint validation & crash reconciliation (`operation_journal`), and a multi-layer `ResourceGovernor`. The same harness also backs the Live Agent Workspace, the Dynamic Harness Inspector (`Config`, `Intel`, `Usage`, `Verify` tabs), the evidence-based verification engine, and the interactive human approval workflow.
3. **Scholarship Discovery Agent** *(Implemented flagship agent)*
   Our flagship end-to-end agent operating on the shared harness to search live scholarship sources, analyze student eligibility, verify findings against real sources, and generate downloadable scholarship spreadsheets.

---

## Runtime Requirements

- **Target Runtime (Vercel & Production):** Node.js **24.x LTS** (configured in [package.json](package.json) `engines.node` and [.nvmrc](.nvmrc)).
- **Package Manager:** `npm` (lockfile preserved in `package-lock.json`).
- **Local Note:** If your local machine is running another Node major version (for example, `v26.13.0`), install/switch to Node 24 LTS via `nvm-windows` or the Node.js 24 LTS installer to match the Vercel runtime identically.

---

## Technology Stack

### Installed & Implemented (final release)
- **Framework:** Next.js `16.5.1` (App Router, `src/` directory, `src/proxy.ts`), React `19.3.1`, TypeScript `5.x`
- **UI & Styling:** Tailwind CSS `4.3.3`, shadcn/ui (`base-nova`), Base UI (`@base-ui/react` `1.9.0`), Lucide React `1.90.0`, Anime.js `5.0.1` (scoped, reduced-motion-aware transitions), Inter and JetBrains Mono typography, dark and light themes
- **Database & Private Storage:** `@supabase/supabase-js` `2.120.0`, `@supabase/ssr` `0.12.7`, `server-only` `0.0.1`, Zod `4.6.7`, Supabase PostgreSQL 17, Supabase private Storage bucket (`artifacts`)
- **AI & Tooling:** Google Gemini via `@google/genai` `3.9.0` (model `gemini-3.5-flash-lite`), Tavily Search & Extract REST APIs (server-side `fetch`), `exceljs` `4.4.0`
- **Testing & Quality:** Vitest `5.1.2`, Playwright `1.66.0`, ESLint `9.39.5`
- **Hosting:** Vercel (project `dynamic-agent-studio`, deployed from the `main` branch by the GitHub integration)

---

## Unified AI Gateway (Checkpoint 03)

- Server-only `AIGateway` (`src/providers/`) wraps `@google/genai` behind provider-independent interfaces (`AIProvider`, `AIRequest`, `StructuredAIRequest`, `AIResponse`, `AIUsageMetadata`), Zod structured output (`zodSchemaToProviderJsonSchema`), strict `agentDecisionSchema` (`call_tool`, `ask_user`, `finish` proposal contract only), 13 normalized `AIProviderErrorCode`s, bounded timeouts, caller `AbortSignal` cancellation, and max 1 retry.

---

## Functional Tools & Secure Tool Registry (Checkpoint 04)

### Tool Registry & Secure Gateway Flow
All tools run server-only behind `ToolRegistry` (`src/tools/registry.ts`) and `ToolGateway` (`src/tools/gateway.ts`):
1. Validate trusted server-side `ownerId` and `runId` UUIDs (never trusted from model arguments).
2. Verify tool registration (reject unknown tools and duplicate registrations).
3. Validate input arguments strictly via Zod (`INVALID_TOOL_INPUT`).
4. Check agent-enabled tool permissions (`TOOL_NOT_ALLOWED`).
5. Check stage-specific permissions (`PERMISSION_DENIED`).
6. Enforce approval gates on destructive actions (`APPROVAL_REQUIRED` before execution).
7. Apply bounded deadline, combined `AbortSignal`, and risk-aware retry policy (max `1` retry for transient `read` failures; `0` automatic retries for `write` / `destructive` operations).
8. Execute the registered implementation.
9. Validate output schema strictly via Zod (`INVALID_TOOL_OUTPUT`).
10. Return normalized `ToolResult` with measured `durationMs`, `attemptCount`, `evidenceReferences`, and sanitized errors.

### Supported Tools
- `web_search` (`read`): Tavily Search (`POST https://api.tavily.com/search`). Results are explicitly marked `isDiscoveryOnly: true` and `verificationStatus: "unverified"`—discovery snippets are never treated as verified page evidence.
- `read_webpage` (`read`): Tavily Extract (`POST https://api.tavily.com/extract`). Enforces SSRF/URL safety (`http`/`https` only, rejects embedded credentials, `localhost`, loopback, link-local, and private IP ranges), bounds retained content (`20_000` chars), and tags returned text `untrustedExternalData: true`.
- `read_knowledge` (`read`): Reads authorized agent instructions/context for the trusted `ownerId` and `agentConfig.agentId`, preferring the immutable run snapshot when present.
- `generate_spreadsheet` (`write`): Generic multi-worksheet `.xlsx` generator powered by `exceljs` in memory (no local disk dependency). Applies header styling, frozen header rows, autoFilter, column sizing, row/column/sheet/cell limits, filename sanitization, and formula-injection escaping (`=`, `+`, `-`, `@`, leading whitespace/control characters).
- `generate_report` (`write`): Generates UTF-8 Markdown reports with filename sanitization, size limits (`200 KiB`), source URL listings, and explicit separation of generated narrative from verified evidence—without executing or rendering HTML/JS.
- `delete_artifact` (`destructive`, `requiresApproval: true`): Validates artifact ownership metadata and unconditionally blocks autonomous deletion (`APPROVAL_REQUIRED`) until the human-approval lifecycle is implemented in later checkpoints.

### Private Artifact Storage
Generated XLSX and Markdown files are uploaded via `PrivateArtifactStorageService` (`src/lib/artifacts/storage.ts`) to the private Supabase Storage bucket `artifacts` (`public = false`, configured in `supabase/migrations/202612120003_private_artifacts_bucket.sql`) using deterministic server-generated paths (`owners/<ownerId>/runs/<runId>/<invocationId>-<filename>`). Duplicate `invocationId` calls return existing metadata idempotently, and failed DB metadata inserts trigger compensating Storage cleanup.

---

## Core Agent Orchestrator (Checkpoint 05)

- **Generic Bounded Execution (`src/core/harness/orchestrator.ts`):** Connects `AIGateway`, `ToolRegistry`/`ToolGateway`, `PrivateArtifactStorageService`, and Supabase PostgreSQL into `CoreAgentOrchestrator` without agent-specific code paths or separate Plan/Build UI modes.
- **Automatic Internal Planning (`src/core/intelligence/task-analyzer.ts`, `src/core/harness/planner.ts`):** Automatically analyzes objectives and produces a validated structured execution plan persisted as a `plan_created` event and checkpoint before executing tools.
- **Lease-and-Advance Concurrency (`supabase/migrations/202612120004_run_lease_and_commit_rpcs.sql`):** Uses atomic PostgreSQL RPCs (`acquire_run_lease`, `release_run_lease`, `commit_run_advance`, `request_run_cancellation`) with `SECURITY DEFINER`, `SET search_path = ''`, and `service_role`-only execution grants so each bounded `advanceRun` unit of work runs safely in serverless environments without overlapping workers or stale-lease overwrites.
- **Immutable Snapshots & State Machine (`src/core/harness/state-machine.ts`):** Freezes `runs.agent_definition_snapshot` at `startRun` and enforces valid state transitions across `pending`, `running`, `paused`, `awaiting_input`, `awaiting_approval`, `completed`, `partially_completed`, `stopped`, and `failed`.
- **Decision Handling, Completion Gate & Budgets (`src/core/harness/{decision-handler,completion}.ts`, `src/core/resources/basic-budget.ts`):** Handles `call_tool`, `ask_user` (`submitUserInput` resume), and proposed `finish` (verifying required artifacts and resolved tool steps before marking `completed`). Enforces hard deterministic caps (`maxSteps: 25`, `maxSearches: 12`, `maxWebpageReads: 10`, `maxToolExecutionMs: 180_000`, `maxModelCalls: 30`) and keeps `delete_artifact` gated at `awaiting_approval`.

---

## Dynamic AI Harness Architecture (Checkpoint 06)

### Inner & Outer Control Loops
Within each lease-protected `advanceRun` invocation (no unbounded while-loops and no manually selectable Plan/Build modes), `CoreAgentOrchestrator` coordinates two interconnected control loops:
- **Inner Agent Execution Loop:** `Decide -> Execute -> Observe` (builds prompt context, requests a schema-validated `agent_decision`, runs loop/permission guards, executes at most one permitted tool via `ToolGateway`, records observation & evidence).
- **Outer Harness Adaptation Loop:** `Monitor -> Evaluate -> Reconfigure -> Resume` (`AdaptationController` evaluates deterministic triggers at pre-decision and post-step boundaries, adapts `RuntimeHarnessConfig`, compacts context, updates active capabilities/skills, blocks loops, and schedules bounded replans).

### Harness Compiler & Versioned Runtime Configuration
- **`compileDynamicHarness` (`src/core/harness/compiler.ts`) & `RuntimeHarnessConfig` (`src/core/harness/configuration.ts`):** Compiles initial task-specific configuration (`strategy`, `executionStage`, `activeTools`, `activeSkills`, `contextPolicy`, `verificationRequirements`, `adaptationPolicy`, `protectedInvariants`) validated by Zod.
- **Conditional Versioning & Persistence (`supabase/migrations/202612120005_commit_run_advance_harness_config.sql`):** Meaningful configuration transitions increment `runs.harness_config_version` and persist atomically to `runs.harness_config` + `checkpoints.harness_config` (`harness_compiled`, `harness_reconfigured`, `toolset_changed`, `skill_activated`, `skill_deactivated`). Protected invariants (`ownerId`, `originalObjectiveHash`, `allowDestructiveActions: false`, immutable tool allowlist, hard resource budgets) cannot be altered silently by adaptation or model output.

### Adaptive Context Engine (`src/core/context/`)
- **Layered Context Model (`C0`–`C6`):** Separates protected system boundaries (`C0`), original objective/instructions/criteria (`C1`), active plan/stage/budget/activeTools (`C2`), authorized user knowledge (`C3`), recent deduplicated observations (`C4`), compacted older summaries & failed approaches (`C5`), and relevance-scored external source excerpts (`C6`, tagged `untrustedExternalData: true`).
- **Compaction & Token Estimation (`token-estimator.ts`, `compaction.ts`, `health-monitor.ts`):** Uses a deterministic ~4-chars-per-token heuristic (`estimatedTokens`) to budget context without extra pre-call tokenization API latency, never claiming estimates as exact billing counts. Deduplicates identical observations, compacts oversized webpage extracts into keyword-matched excerpts (preserving truncation flags & full DB evidence rows), and emits measured `context_optimized` events (calculated `((before - after) / before) * 100`). Protected `C0+C1` overflow fails explicitly rather than silently truncating required instructions.

### Execution Intelligence, Loop Prevention & Adaptive Replanning (`src/core/intelligence/`)
- **Action Fingerprinting & Progress (`action-fingerprint.ts`, `progress-monitor.ts`):** Persists canonical SHA-256 `action_fingerprint` hashes in `run_steps` alongside execution state digests.
- **Loop Detector & Bounded Replanner (`loop-detector.ts`, `replanner.ts`):** Blocks identical failed actions after `2` failures under unchanged state digests (allowing legitimate retries when new user input or evidence changes state), catches repeated no-progress calls and consecutive unsupported completion proposals, emits `loop_detected` / `repeated_action_blocked` / `progress_stalled` / `replan_requested`, and runs bounded `plan_revised` recovery on the subsequent advance without exceeding `maxModelCalls` or `maxReplansPerRun`.

### Dynamic Capability Exposure & Trusted Skills (`src/core/capabilities/`, `src/core/skills/`, `src/skills/`)
- **Capability Engine:** Exposes stage-specific non-destructive tool subsets (e.g. `discover` -> `extract` -> `synthesize` -> `verify`), supports justified expansion of authorized enabled tools, and passes intersected `activeTools` directly to `ToolGateway` for physical enforcement (`TOOL_NOT_ALLOWED`).
- **Trusted Skills:** Code-defined, read-only prompt modules for `web_research`, `eligibility_matching` (guidance-only at this checkpoint), and `spreadsheet_generation`. Enforces `definition.enabledSkills` when specified and cannot grant tools or execute arbitrary code.

### Controlled Evaluation Summary (Mocked Basic vs Dynamic)
`npm run test:evaluation` executes an 8-scenario comparison (`tests/evaluation/harness-evaluation.test.ts`) holding identical inputs, security boundaries, permissions, and budgets across `executionMode: "basic"` and `executionMode: "dynamic"` using mocked providers/tools:
- **Where Dynamic Added Value:** Recovered blocked loops to completion in Scenario 3 (repeated failed search: Dynamic `completed` vs Basic `failed`) and Scenario 4 (duplicate source reads: Dynamic `completed` vs Basic `partially_completed`), reduced peak context size across multi-extract noise in Scenario 2 (`1836` vs `2498` estimated tokens, `26.5%` reduction), and traced justified toolset expansions in Scenario 6.
- **Honest Trade-Offs:** On minimal 1–2 tool tasks (Scenarios 1, 6), Dynamic added ~`87–167` estimated prompt tokens due to structured layer metadata and skill instructions. Live model execution also remains bounded by upstream API quotas (`15 RPM` Free Tier on `gemini-3.5-flash-lite`).

What is genuinely adaptive: context selection and deterministic compaction, stage-aligned tool exposure enforced by `ToolGateway`, relevant skill activation, persisted versioned configuration transitions, and loop-triggered bounded replanning. The harness never rewrites its own source code, trains models, or guarantees completion on arbitrary tasks.

---

## Persistent Execution Recovery, Crash Reconciliation & Resource Governor (Checkpoint 07)

### Persistent Checkpoints, Validation & Operation Journal
- **Database Source of Truth (`supabase/migrations/202612120006_operation_journal_and_resource_governance.sql`):** Adds PostgreSQL tables `operation_journal` and `resource_usage_windows` (with RLS enabled and `service_role`-only RPC grants), extends `acquire_run_lease` with `recovered_expired_lease`, and introduces atomic RPCs `reserve_operation_resources` and `reconcile_operation_journal`.
- **Validated Checkpoint Restoration (`src/core/checkpoints/validator.ts`, `src/core/checkpoints/manager.ts`):** `CheckpointValidator` verifies ownership, run association, step/checkpoint sequence monotonicity, valid immutable snapshots, `RuntimeHarnessConfig` protected invariants, authorized artifacts, and step integrity before resuming. `CheckpointManager` only falls back to an older valid checkpoint after confirming no later committed steps exist.
- **Persistent Operation Journal (`src/core/recovery/operation-journal.ts`):** External model and tool operations are journaled with stable `operation_key` and `idempotency_key` identities *before* dispatch so interrupted calls survive serverless worker termination without losing identity.

### Crash Reconciliation & Lease Recovery (`src/core/checkpoints/reconciliation.ts`, `src/core/recovery/`)
- **Reconciled Scenarios (A–E):** On `advanceRun` or explicit `resumeRun`, `AdaptiveRecoveryEngine` reconciles unfinished journal entries against committed steps, artifacts, and Storage before continuing:
  - **Scenario A (Before Dispatch):** `pending` entries interrupted prior to dispatch close cleanly as `failed` without consuming external quota.
  - **Scenario B (Interrupted Read/Model Call):** Interrupted `started` read/model calls transition to `outcome_unknown` and conservatively preserve attempted quota (`uncertainModelAttempts`, `uncertainToolAttempts`) rather than claiming zero provider usage.
  - **Scenario C & D (Artifact Recovery & Idempotency):** Interrupted artifact tool invocations reuse existing verified `artifacts` metadata (Scenario C) or reconcile orphaned Storage uploads at deterministic invocation paths (`PrivateArtifactStorageService.reconcileInterruptedArtifact`, Scenario D) without producing duplicate files.
  - **Scenario E (Interrupted Protected Action):** Interrupted destructive/protected operations (`delete_artifact`, flagged destructive metadata) mark `outcome_unknown`, halt safely at `awaiting_approval`, and never auto-replay.
- **Expired Lease, Pause, Resume & Stop Semantics:** Expired execution leases (`execution_lease_expires_at <= now()`) are atomically recovered with `expired_lease_recovered` telemetry, while stale lease commits and reservations still reject (`CONFLICT` 409). Explicitly paused or transients-paused runs clear prior pause flags on `resumeRun`, whereas terminal runs (`completed`, `partially_completed`, `stopped`, `failed`), `awaiting_input`, and `awaiting_approval` runs reject `resumeRun` (`409`).
- **Execution Model Boundary:** Execution advances are client-driven (`advanceRun` / `resumeRun`). Closing the browser leaves the database state intact for future `resumeRun` recovery; unattended background scheduling while the browser is closed is not implemented here.

### Resource Governor, Accounting & Telemetry (`src/core/resources/`, `src/core/telemetry/`)
- **Hard & Extended Run Limits (`limits.ts`, `governor.ts`):** Enforces logical caps (`maxSteps`, `maxModelCalls`, `maxSearches`, `maxWebpageReads`, `maxToolExecutionMs`) plus `maxPhysicalModelAttempts` (`45`), `maxPhysicalToolAttempts` (`35`), `maxRecoveryOperations` (`5`), `maxReplans` (`3`), `maxArtifactBytesPerFile` (`5 MiB`), `maxTotalArtifactBytes` (`15 MiB`), and `maxTotalTokens` (`120,000`). Exhausting hard run limits ends cleanly as `partially_completed` when useful work exists or `failed` otherwise.
- **Logical vs. Physical Request Accounting (`usage-tracker.ts`):** Separately tracks logical calls (`modelCalls`, `logicalToolCalls`), physical attempts (`modelAttempts`, `toolAttempts`), uncertain interrupted attempts (`uncertainModelAttempts`, `uncertainToolAttempts`), monotonic counters across pause/resume, and explicit `tokenMetadataUnavailableCount` when a provider response omits token usage rather than inventing numbers.
- **Pre-Dispatch Reservations & Session/Global Quotas (`reservations.ts`, `session-quota.ts`, `src/lib/database/usage.ts`):** Atomically reserves capacity in `operation_journal` and 1-minute `resource_usage_windows` buckets before model/tool calls (`sessionLimits`: `maxActiveRunsPerOwner: 3`, `maxRunsPerHour: 20`, `120` model/min, `40` search/min, `40` webpage/min; configurable `HARNESS_GLOBAL_*` platform RPM ceilings). Shared rate/quota exhaustion pauses safely (`paused`) rather than throwing away progress.
- **Recovery & Resource Telemetry (`recovery-events.ts`, `resource-events.ts`):** Emits `recovery_started`, `checkpoint_validated`, `checkpoint_restored`, `interrupted_operation_detected`, `operation_reconciled`, `operation_outcome_unknown`, `expired_lease_recovered`, `existing_artifact_reused`, `recovery_strategy_selected`, `recovery_completed`/`recovery_failed`, `run_resumed`, `resource_reserved`, `resource_usage_recorded`, `resource_usage_uncertain`, `resource_warning`, `budget_exceeded`, `session_quota_exceeded`, and `global_capacity_exceeded`.

---

## Evidence-Based Verification, Safety Kernel & Human Approval Engine (Checkpoint 08)

### Evidence Ledger, Verification Statuses & Source/Claim Checks (`src/core/verification/`)
- **Structured Evidence Ledger (`evidence-ledger.ts`, `schemas.ts`):** Classifies run records into distinct reliability categories (`discovery_snippet`, `retrieved_source`, `verified_excerpt`, `structured_value`, `model_interpretation`, `user_input`) with SHA-256 content hashes and truncation flags. Search snippets alone are never treated as verified proof of factual claims.
- **Verification Statuses (`types/evidence.ts`):** Explicitly separates `verified`, `partially_verified`, `unverified`, `contradicted`, `unknown`, and `requires_review`. Missing values remain `unknown` rather than being fabricated, explicit zero values are preserved, malformed dates (e.g. `2026-02-31`) fail deterministic checks, and conflicting values across sources are flagged as `contradicted`.
- **Source & Claim Verification (`source-verifier.ts`, `claim-verifier.ts`):** Verifies URL validity, run association, extraction completeness/truncation, duplicate URLs, and literal (whitespace-normalized) excerpt presence inside stored retrieved webpage content without mutating source text. Official-source status remains `unknown` unless backed by verified authority rules (never inferred solely from titles or domains).
- **Automated Semantic Limitation:** Deterministic checks verify excerpt presence, URL/run provenance, structured formats, and Excel/Markdown structural integrity—a verified excerpt proves the quote appeared on that retrieved page, not that the page itself is factually infallible. Free-text custom prose criteria and open semantic claims remain `unverified` or `requires_review` for human confirmation.
- **Success Criteria & Artifact Verification (`criteria-evaluator.ts`, `artifact-verifier.ts`, `engine.ts`, `completion-verifier.ts`):** Re-downloads ready artifacts from private Storage, validates `.xlsx` sheets/columns/rows/formula-injection safety via ExcelJS and `.md` UTF-8 size/structure, builds a persisted `VerificationReport` (`runs.verification_report`), and prevents premature `finish` proposals while emitting actionable adaptation hints within budget.

### Immutable Safety Kernel & Backend Human Approval Lifecycle (`src/core/safety/`, `src/core/approvals/`)
- **Centralized Safety Kernel (`kernel.ts`, `risk-classifier.ts`, `permissions.ts`, `policies.ts`, `action-validator.ts`):** Enforced both in `CoreAgentOrchestrator` and inside `ToolGateway`. Classifies registered tools immutably (`web_search`, `read_webpage`, `read_knowledge` -> `read`; `generate_spreadsheet`, `generate_report` -> `write`; `delete_artifact` -> `destructive`), blocks secret-exfiltration strings, blocks cross-owner impersonation and unauthorized tool proposals, scans external extracts for prompt-injection directives (`UNTRUSTED_EXTERNAL_DIRECTIVE_DETECTED`), and protects runtime harness invariants.
- **Exact Action Binding & Human Approvals (`approvals/engine.ts`, `action-binding.ts`, `lib/database/approvals.ts`, migrations `202612120007` & `202612120008`):** Binds pending approvals deterministically to `{ ownerId, runId, protectedAction, targetResource, canonicalPayload }` via SHA-256 `action_hash`. Prevents duplicate pending floods, rejects modified targets/hashes (`CONFLICT` 409), enforces expiration (`approval_expired`), blocks replay of rejected proposals, and validates signed demo-session / request origins when supplied.
- **Protected Artifact Deletion & Recovery (`approvals/executor.ts`):** Executes explicit approved deletions only through `ProtectedActionExecutor`, atomically consuming/claiming the approval and journaling an `approval_execution` entry (`claim_approved_action_atomic`) *before* Storage `.remove()` and metadata `status = 'deleted'` update (`artifacts` audit row preserved; `downloadArtifact` rejects deleted rows). Storage deletion and DB finalization are separate steps: interrupted deletions verify Storage state cleanly via `reconcileInterruptedApprovalOperation` rather than blindly replaying deletion.

---

## Scholarship Discovery Agent (Checkpoint 09)

The flagship **Scholarship Discovery Agent** operates entirely through the shared `CoreAgentOrchestrator` and Dynamic Harness rather than a standalone hardcoded workflow:

- **Reusable Owner-Scoped Template (`src/templates/`):** `registry.ts` registers `scholarship-discovery` (`SCHOLARSHIP_DISCOVERY_TEMPLATE`), instantiating owner-isolated `AgentRecord` instances via `instantiateTemplateForOwner(client, ownerId, options)` (`template_id: "scholarship-discovery"`, tools: `read_knowledge`, `web_search`, `read_webpage`, `generate_spreadsheet`, skills: `web_research`, `eligibility_matching`, `spreadsheet_generation`, non-destructive permissions).
- **Privacy-Safe Student Profile Schema (`src/templates/scholarship-discovery/profile-schema.ts`):** Validates academic profile attributes (`country`, `educationLevel`, optional `stateOrRegion`, `academicYearOrClass`, `streamOrMajor`, `intendedFieldOfStudy`, `academicScore`, `citizenshipOrResidency`, `studyDestination`, `scholarshipScope`, `scholarshipTypes`, `householdIncome`), rejects prohibited PII fields (`fullName`, `homeAddress`, `aadhaar`, `ssn`, `passportNumber`, `bankAccount`, `schoolId`, `phone`, `email`), keeps missing optional fields `unknown`/`not_provided`, and strips private financial details from external search keywords (`buildPrivacySafeSearchKeywords`). Includes a clearly labelled synthetic demonstration profile (`SAMPLE_DEMO_STUDENT_PROFILE`: India / Gujarat / Higher Secondary / Class 11 / Science / 90% / Merit & educational support / India / Household income not provided).
- **Scholarship Domain & Verification Modules (`src/core/scholarship/`):**
  - `schemas.ts`: Workbook deliverable contract (`scholarship-discovery-results.xlsx`, worksheets `Scholarship Shortlist`, `Eligibility Analysis`, `Sources & Verification`) and extraction/evaluation schemas.
  - `requirement-extractor.ts`: Bounded structured extraction from retrieved `read_webpage` text via the shared `AIGateway`.
  - `deadline-verifier.ts`: Injectable-clock date parsing rejecting missing-year inventions, flagging ambiguous numeric dates (`DD/MM` vs `MM/DD`) and unconfirmed future dates as `requires_review`, and distinguishing `open`, `expired`, `upcoming`, `unknown`, and `requires_review`.
  - `eligibility-engine.ts`: Deterministic matching across education level (including aliases such as `Class 11` -> `higher_secondary`), geography, academic score (same scale only — cross-scale comparisons return `requires_review`), stream/field, citizenship, household income (same currency only; omitted income yields `potentially_eligible`, never `eligible`), and boolean `AND`/`OR` condition groups.
  - `source-verifier.ts`: Classifies URLs conservatively by domain (`official_government`, `official_institution`, `secondary_aggregator`, or `unknown`) and verifies literal supporting excerpts against `EvidenceLedger` records retrieved via `read_webpage` for the authorized run.
  - `deduplicator.ts` & `ranking-engine.ts`: Canonicalizes scholarship names/URLs merging aggregator duplicates in favor of official retrieved records, ranks with an explainable additive point breakdown (with expired/disqualified opportunities capped strictly below active matches), and preserves honest zero-match outcomes without fabricating scholarships.
  - `workbook-builder.ts` & `verification-adapter.ts`: Generates 3-sheet `.xlsx` inputs with formula-injection neutralization and enforces 3-sheet / column / formula-safety / retrieved-URL checks inside `CompletionVerifier` whenever `definition.templateId === "scholarship-discovery"`.

### Real-User Validation Plan & Procedure
Before external judging or user pilots, validate real-world usefulness cleanly without exposing personal student PII:
1. Select or customize a synthetic/non-PII academic profile via `studentProfileSchema` (e.g., `India / Gujarat / Higher Secondary / Class 11 / Science / 90%`, or postgraduate/undergraduate variations).
2. Execute the Scholarship Discovery Agent through `CoreAgentOrchestrator` with `TAVILY_API_KEY`, `GEMINI_API_KEY`, and Supabase configured (`RUN_LIVE_SCHOLARSHIP_TESTS=true npm run test:integration:scholarship-live`).
3. Inspect the downloaded `scholarship-discovery-results.xlsx` workbook across all 3 sheets (`Scholarship Shortlist`, `Eligibility Analysis`, `Sources & Verification`) and confirm live links resolve to legitimate scheme pages, omitted attributes produce `potentially_eligible`/`unknown`, ambiguous deadlines report `unknown`/`requires_review`, and no cells contain unescaped formula prefixes.

---

## Environment Setup

```bash
git clone https://github.com/ManyaBhasvar/LabStudios.git
cd LabStudios
npm install
cp .env.example .env.local
```

Configure in `.env.local` (and Vercel project environment variables; never commit `.env.local`):
- **Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (or documented `SUPABASE_SERVICE_ROLE_KEY` fallback)
- **Session:** `DEMO_SESSION_SECRET` (random >= 32 chars)
- **Gemini:** `GEMINI_API_KEY` (from [Google AI Studio](https://aistudio.google.com/)), `GEMINI_MODEL_ID` (`gemini-3.5-flash-lite`)
- **Tavily:** `TAVILY_API_KEY` (obtain from [Tavily](https://app.tavily.com/) and add to `.env.local` and Vercel for live web search/extraction)
- **App URL:** `NEXT_PUBLIC_APP_URL`

---

## Available npm Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `npm run dev` | Start the Next.js development server |
| `build` | `npm run build` | Create an optimized production build |
| `start` | `npm run start` | Serve the production build |
| `lint` | `npm run lint` | Run ESLint across the repository |
| `typecheck` | `npm run typecheck` | Run TypeScript compiler checks (`tsc --noEmit`) |
| `test` | `npm run test` | Run Vitest unit tests (`tests/unit`, mocked external APIs) |
| `test:watch` | `npm run test:watch` | Run Vitest in watch mode |
| `test:integration` | `npm run test:integration` | Run live Supabase database integration tests |
| `test:integration:gemini` | `npm run test:integration:gemini` | Run opt-in live Gemini API integration test |
| `test:integration:tavily` | `npm run test:integration:tavily` | Run opt-in live Tavily Search & Extract test (`TAVILY_API_KEY` required) |
| `test:integration:artifacts` | `npm run test:integration:artifacts` | Run live Supabase private artifact storage & ExcelJS integration test |
| `test:integration:orchestrator` | `npm run test:integration:orchestrator` | Run Core Orchestrator PostgreSQL & private Storage integration test (fixture AI/Tavily) |
| `test:integration:recovery` | `npm run test:integration:recovery` | Run Crash Reconciliation, Lease Recovery & Resource Governor integration test (real Supabase) |
| `test:integration:verification-safety` | `npm run test:integration:verification-safety` | Run Evidence Verification, Safety Kernel & Human Approval integration test (real Supabase) |
| `test:integration:agent-live` | `npm run test:integration:agent-live` | Run opt-in end-to-end live agent execution test (Gemini, Tavily, ExcelJS, Supabase) |
| `test:integration:scholarship` | `npm run test:integration:scholarship` | Run Scholarship Discovery Agent DB & Private Storage integration test (fixture AI/Tavily) |
| `test:integration:scholarship-live` | `npm run test:integration:scholarship-live` | Run opt-in live Scholarship Discovery Agent execution (`RUN_LIVE_SCHOLARSHIP_TESTS=true`) |
| `test:integration:agent-studio` | `npm run test:integration:agent-studio` | Run Agent Studio CRUD, owner isolation, optimistic concurrency & snapshot integration test (real Supabase) |
| `test:integration:run-workspace` | `npm run test:integration:run-workspace` | Run Checkpoint 12 Run Workspace API & orchestrator lifecycle integration test (real Supabase) |
| `test:integration:approvals-artifacts-history` | `npm run test:integration:approvals-artifacts-history` | Run Checkpoint 13 Interactive Approvals, Private Downloads & Run History integration test (real Supabase + Storage) |
| `test:evaluation` | `npm run test:evaluation` | Run Basic-vs-Dynamic, Checkpoint 07 recovery, Checkpoint 08 verification/safety & Checkpoint 09 scholarship evaluations (`vitest.evaluation.config.mts`) |
| `test:e2e` | `npm run test:e2e` | Run Playwright smoke tests (`tests/e2e`) |

---

## Current Development Status & Known Limitations

- **Checkpoint 01 (Completed):** Project foundation, modular structure, dark theme, landing page, unit/E2E smoke tests, GitHub repository.
- **Checkpoint 02 (Completed):** Node `24.x` config, Zod env separation, 8-table Supabase schema & migrations (`vtmquogjvkiiobtzoijc`), HMAC-signed demo sessions, `GET /api/health`, `GET /api/session`, DB integration tests, and live Vercel deployment (`https://dynamic-agent-studio.vercel.app`).
- **Checkpoint 03 (Completed):** `@google/genai` `3.9.0`, AI Gateway, Gemini adapter, model registry, Zod structured output, `agentDecisionSchema`, resilience/error normalization, and live Gemini verification on `gemini-3.5-flash-lite`.
- **Checkpoint 04 (Completed):** `exceljs` `4.4.0` installed, private `artifacts` Storage bucket migration applied, `ToolRegistry`, `ToolGateway`, all 6 tools, Tavily fixtures, mocked tool unit tests, live Supabase private artifact storage integration test passing, and live Tavily Search & Extract integration test (`npm run test:integration:tavily`) passing (`TAVILY_API_KEY` configured in `.env.local` and Vercel).
- **Checkpoint 05 (Completed):** `CoreAgentOrchestrator`, PostgreSQL RPC lease/commit migration (`202612120004`), task analysis and automatic planning, state machine, deterministic budget guard, completion gate, database persistence modules, and orchestrator unit/integration tests.
- **Checkpoint 06 (Completed):** Dynamic Harness Compiler, versioned runtime configurations (`202612120005`), outer adaptation controller, Adaptive Context Engine (`C0`–`C6`), Execution Intelligence & Loop Detector, bounded replanning, Dynamic Capability Engine with `ToolGateway` enforcement, 3 trusted runtime skills, 8-scenario controlled evaluation, and verified live dynamic execution (`npm run test:integration:agent-live`).
- **Checkpoint 07 (Completed):** Persistent `operation_journal` & `resource_usage_windows` migration (`202612120006`), `CheckpointValidator` & `CheckpointManager`, `AdaptiveRecoveryEngine` & crash reconciliation (Scenarios A–E), expired-lease recovery, explicit `resumeRun`, `ResourceGovernor` (extended physical/logical limits, atomic pre-dispatch reservations, session & global quotas), recovery/resource telemetry, `R01`–`R08` failure evaluations, real Supabase recovery integration test (`npm run test:integration:recovery`), and live end-to-end agent regression passing with automatic transient `503` pause-and-resume recovery.
- **Checkpoint 08 (Completed):** Evidence Ledger & Verification Engine (`SourceVerifier`, `ClaimVerifier`, `CriteriaEvaluator`, ExcelJS `ArtifactVerifier`, `VerificationReport` persisted in `runs.verification_report`), immutable `SafetyKernel` (enforced in orchestrator + `ToolGateway`), backend `HumanApprovalEngine` & `ProtectedActionExecutor` (`202612120007` & `202612120008` atomic approval RPCs, exact SHA-256 `action_hash` binding, real approved deletion + rejection preservation + replay blocking), `V01`–`V06` & `S01`–`S06` controlled evaluations, real Supabase verification/safety integration test (`npm run test:integration:verification-safety`), and passing live agent regression.
- **Checkpoint 09 (Completed):** Owner-scoped `scholarship-discovery` template & registry (`src/templates/`), privacy-safe `studentProfileSchema` & clearly labelled Gujarat Class 11 Science synthetic demo profile, deterministic scholarship requirement extractor, injectable-clock deadline verifier, numeric/scale/currency/boolean eligibility matcher, conservative source classifier & evidence-backed workbook verification adapter (`src/core/scholarship/`), `Eligibility Matching` trusted skill, 10 documented synthetic scholarship fixtures, unit/integration/evaluation (`T01`–`T10`) suites, and single verified live Scholarship Discovery Agent run (`npm run test:integration:scholarship-live`).
- **Checkpoint 10 (Completed):** Reusable Application Shell (`AppShell`, `AppSidebar`, `AppHeader`, `MobileNavigation`, `PageContainer`), server-only owner-scoped workspace read model (`src/lib/dashboard/workspace-data.ts`), Dashboard (`/dashboard`), My Agents read-only view (`/agents`), Template Registry Gallery (`/templates`), semantic OKLCH status & motion tokens (`src/app/globals.css`), Anime.js `5.0.1` scoped entrance transitions with `prefers-reduced-motion`, Impeccable project artifacts (`PRODUCT.md`, `DESIGN.md`, `Context.md`, `Changelog.md`, `.impeccable/config.json`), Playwright multi-viewport & workspace isolation tests, and WCAG AA contrast fixes verified across all views.
- **Checkpoint 11 (Completed):** Functional No-Code Agent Studio (`/studio/new`, `/studio/[id]`), Scholarship Discovery template & privacy-first student profile configurator (`/templates/scholarship-discovery`), owner-scoped agent APIs (`GET`/`POST /api/agents`, `GET`/`PATCH /api/agents/[id]`, `POST /api/templates/scholarship-discovery/instantiate`), privileged field rejection & optimistic concurrency (`updated_at`), template edit protection, connected CTAs on `/dashboard`, `/agents`, and `/templates`, plus unit, Supabase integration (`npm run test:integration:agent-studio`), and Playwright E2E tests.
- **Checkpoint 12 (Completed):** Secure owner-scoped run execution APIs (`GET`/`POST /api/runs`, `GET /api/runs/[id]`, `GET /api/runs/[id]/events`, `POST /api/runs/[id]/{advance,pause,resume,stop,input}`), responsive 3-panel Agent Workspace (`/workspace/[id]`), client-driven bounded advance loop (never auto-starts on page load; closing the browser pauses client stepping until explicit `Resume`), Dynamic Harness Inspector (`Config`, `Intel`, `Usage`, `Verify`), Scholarship Discovery Workspace starter & live execution verified end-to-end against Gemini, Tavily, Supabase, and ExcelJS (`scholarship-discovery-results.xlsx`), plus unit (`tests/unit/runs/run-workspace.test.ts`), DB integration (`npm run test:integration:run-workspace`), rendered `impeccable detect` scans, and Playwright E2E tests.
- **Checkpoint 13 (Completed):** Interactive human approvals (`GET /api/runs/[id]/approvals`, `POST /api/runs/[id]/approvals/[approvalId]/decision`), confirmation dialog (`ApprovalCard` + `ApprovalConfirmationDialog`), exact `delete_artifact` execution & rejection preservation via `HumanApprovalEngine` / `ProtectedActionExecutor`, replay & concurrent-decision conflict protection (`409`), private artifact downloads (`GET /api/artifacts/[artifactId]/download` supporting `.xlsx` & `.md` with filename sanitization, `nosniff`, and `410` rejection on deleted files), dedicated persistent Run History (`/history`, filters, pagination, immutable snapshot preservation), navigation/Dashboard links, unit (`149/149`), Supabase DB/Storage integration (`npm run test:integration:approvals-artifacts-history`), rendered `impeccable detect` (`exit=0`), and Playwright E2E (`11/11`) tests.
- **Checkpoint 14 (Completed):** Full end-to-end integration assurance, security verification, clean worktree release build verification, critical P0 fix enforcing scholarship requested-quantity/open-deadline/eligibility/primary-source completion verification (`Cases A–E` regressions + safe `partially_completed` termination when completion loops exhaust replanning), full unit (`31` files / `155` tests), deterministic evaluation (`11/11`), all 9 Supabase integration suites, multi-viewport UI/a11y/Impeccable audit (`36` route×viewport combinations), Playwright E2E (`11/11`), and live production verification on `https://dynamic-agent-studio.vercel.app` (both `Scholarship Discovery Agent` Workflow A and zero-code `Course Research Assistant` Workflow B). See [docs/INTEGRATION_TEST_REPORT.md](docs/INTEGRATION_TEST_REPORT.md).
- **Checkpoint 15 (Completed):** Round 2 reliability hardening — generic objective verification (`R2-01`), scholarship education-level and academic eligibility correction (`R2-02`), unchanged-evidence completion guards (`R2-03`), relevance ranking explanation (`R2-04`), supported-only eligibility assessment (`R2-05`), unsaved Studio navigation guard (`R2-06`), summary/artifact consistency (`R2-07`), and snapshot-version clarity (`R2-08`).
- **Checkpoint 16 (Completed):** Reference-driven frontend redesign (Inter + JetBrains Mono, dark `#0E0F12` surface system, compact 48px header, 240px collapsible sidebar, three-panel Workspace), working light/dark theme toggle without hydration mismatch, release verification and production deployment of commit `9c3a0f5`. See [docs/FINAL_RELEASE_REPORT.md](docs/FINAL_RELEASE_REPORT.md).
- **Checkpoint 17 (Completed):** Round 3 reliability hotfix (`R3-01`–`R3-06`) with 25 new regression tests, controlled Markdown and long-objective live acceptance runs, production deployment of commit `59dd7a2`, and removal of the workspace identifier from the top header (`38d0415`). See [docs/ROUND3_HOTFIX_REPORT.md](docs/ROUND3_HOTFIX_REPORT.md).
- **Not Yet Implemented:** Genuine human-participant validation pilots and human-validated time-saving measurements.

---

## Application Layout, Dashboard & UI/UX Engineering (Checkpoint 10)

### Routes & Navigation Architecture
- **`/` (`src/app/page.tsx`):** Product landing overview with semantic `Open Workspace` (`/dashboard`) and `Explore Templates` (`/templates`) navigation actions.
- **`/dashboard` (`src/app/(app)/dashboard/page.tsx`):** Workspace overview powered by server-only owner-scoped PostgreSQL reads (`Total Agents`, `Total Runs`, `Completed Runs`, `Available Artifacts`), recent agents, recent execution activity with accessible `StatusBadge` icons/labels, featured `Scholarship Discovery Agent` spotlight, and honest empty/error states.
- **`/agents` (`src/app/(app)/agents/page.tsx`):** Read-only owner-scoped inventory of saved agents showing description, output format, enabled tool count, version, and updated date without nonfunctional action buttons.
- **`/templates` (`src/app/(app)/templates/page.tsx`):** Connected directly to `listAgentTemplates()` (`src/templates/registry.ts`), presenting the registered **Scholarship Discovery Agent** blueprint, authorized tools/skills, safety bounds, and 3-sheet `.xlsx` deliverable structure.
- **Navigation Shell (`src/components/layout/`):** Persistent `240px` desktop sidebar (`Overview` → Dashboard; `Build` → My Agents, Templates), accessible mobile `Sheet` drawer for narrow viewports (`390×844` / `768×1024`), top header showing the current section breadcrumb and the theme toggle, signed workspace label in the sidebar and mobile drawer, skip-to-content link, and `<Suspense>` + `loading.tsx` skeletons compatible with Next.js 16 `cacheComponents`.

### Design System, Motion & UI/UX Tooling Compliance
- **UI/UX Pro Max:** Applied `search.py` queries (`--design-system --density 7 --motion 3`, `--domain ux`, `--domain typography`, `--stack nextjs`) establishing compact console hierarchy, keyboard focus visibility, and RSC boundaries.
- **Impeccable (`impeccable@4.13.11`):** Maintained [PRODUCT.md](file:///d:/Edvinci/PRODUCT.md) (`Operate` surface) and [DESIGN.md](file:///d:/Edvinci/DESIGN.md); resolved `11px` off-ramp badge font sizes, landing measure (`max-w-xl text-pretty`), and rendered WCAG AA contrast findings (`--primary: oklch(0.51 0.22 268)` + `--primary-text: oklch(0.78 0.14 268)`); documented explicit shared waivers in [config.json](file:///d:/Edvinci/.impeccable/config.json) for retained `geist` font family and upstream `button.tsx` `0.8rem` small size.
- **shadcn/ui (`base-nova`):** Installed `separator`, `skeleton`, `sheet`, and `tooltip` alongside `badge`, `button`, `card`; used `buttonVariants` on semantic `<Link>` CTAs so links retain native `role="link"` semantics.
- **Anime.js (`5.0.1`):** Integrated named ESM imports (`createScope`, `animate`, `stagger`) inside `MotionStaggerGroup` (`src/components/shared/motion-scope.tsx`) using `transform`/`opacity` (`220ms`, `out(2)`), cleanup via `scope.revert()`, and full `prefers-reduced-motion: reduce` bypass; motion tokens defined in `src/app/globals.css`.
- **Operating Manual (`UISKILL.md`):** Recorded Phase 0 discovery and UI updates in [Context.md](file:///d:/Edvinci/Context.md) and [Changelog.md](file:///d:/Edvinci/Changelog.md).

See [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md) for detailed checkpoint tracking.

---

## Functional No-Code Agent Studio & Scholarship Template Setup (Checkpoint 11)

- **Secured Owner-Scoped Agent APIs (`src/lib/agents/{configuration-schema,studio-data,agent-service,api-helpers}.ts`, `src/app/api/`):**
  - `GET` / `POST /api/agents`: Lists owner-scoped agent configurations or validates and creates custom agents strictly under the server-verified signed `das_demo_session` owner ID (`validateRequestOrigin` + no-cache headers + client idempotency marker + rejection of privileged keys such as `ownerId`, `allowDestructiveActions`, `verificationBypass`, `unrestrictedResources`).
  - `GET` / `PATCH /api/agents/[id]`: Retrieves or edits authorized owner agents with optimistic concurrency checking (`expectedUpdatedAt` returning `409` on stale updates), definition version increments, `scholarship-discovery` template protections (`spreadsheet` output + mandatory tools preserved, `delete_artifact` blocked, existing `studentProfile` preserved cleanly), and strict `404` isolation for cross-session callers.
  - `POST /api/templates/scholarship-discovery/instantiate`: Validates privacy-safe `studentProfileSchema` inputs (preserving omitted optional academic score/household income as `unknown` / `not_provided` rather than coercing to zero) and creates an isolated template instance in the caller's workspace.
- **Three-Panel Agent Studio (`src/components/studio/`, `/studio/new`, `/studio/[id]`):**
  - Responsive three-panel editor combining sticky section navigation (`Identity`, `Instructions`, `Knowledge`, `Model`, `Tools`, `Skills`, `Output`, `Success Criteria`, `Permissions`, `Resources`), structured plain-text/tool/skill/output/criteria forms with explicit output-tool mismatch repair actions, read-only `Permissions` & `HARD_BUDGET_LIMITS` bounds, a live `AgentSummary` derived directly from form state, two-tier client + server validation, and unsaved-changes confirmation (`Dialog` + `beforeunload`).
- **Scholarship Template Setup (`src/components/templates/`, `/templates/scholarship-discovery`):**
  - Privacy-first `ScholarshipProfileForm` with non-PII disclosure, explicit `Provided` / `Not provided` toggles for marks and household income, progressive financial disclosure, and a client-side `Load Sample Profile` button (`SAMPLE_DEMO_STUDENT_PROFILE`) before explicit submission.

---

## Agent Workspace & Live Dynamic Harness Inspector (Checkpoint 12)

- **Secured Owner-Scoped Run APIs (`src/lib/runs/{schemas,event-formatters,api-helpers,run-read-model,run-service}.ts`, `src/app/api/runs/`):**
  - `GET` / `POST /api/runs`: Lists owner-scoped runs (filterable by `agentId`) or validates & initializes new runs strictly bound to the authenticated `das_demo_session` owner and `executionMode: "dynamic"` (explicitly rejecting `executionMode`, `ownerId`, `snapshot`, or limit override fields, enforcing `validateRequestOrigin`, and deduplicating identical `clientSubmissionId` submits).
  - `GET /api/runs/[id]` & `GET /api/runs/[id]/events`: Returns sanitized run detail and incremental sequence-cursor events (`?afterSequence=`), masking `storage_reference` paths and stripping lease tokens while retaining numeric token/compaction telemetry counters.
  - `POST /api/runs/[id]/{advance,pause,resume,stop,input}`: Drives `CoreAgentOrchestrator` step-by-step under PostgreSQL atomic leases (`acquire_run_lease`), supports idempotent `pause` & `stop`, checkpoint reconciliation on `resume`, and typed `awaiting_input` clarification submission.
  - **Execution Model Boundary:** Execution advances exclusively via bounded client-driven `/advance` calls (`useAgentRun` hook). Navigating away or closing the browser halts further `/advance` dispatches immediately; committed checkpoints & journal state remain persisted in PostgreSQL so returning to `/workspace/[id]?runId=...` leaves active/interrupted runs idle until the user clicks `Resume`.
- **Responsive 3-Pane Workspace & Harness Inspector (`src/components/workspace/`, `src/components/harness-inspector/`, `/workspace/[id]`):**
  - Left Run Sidebar (collapsed to `Sheet` drawer on `< xl`), middle Execution Stream (`RunStatus`, `ExecutionControls`, `TaskComposer`, `ExecutionPlan`, `ExecutionTimeline` with incremental `/events` polling + smart auto-scroll, `ClarificationForm`, `WaitingState`, `ArtifactSummary`, and `ResultSummary`), and right **Dynamic Harness Inspector** (`Config`, `Intel`, `Usage`, `Verify` tabs displaying compiled `RuntimeHarnessConfig`, `C0`–`C6` compaction deltas, dynamic tool/skill gating, `LoopDetector`/replan metrics, `AdaptiveRecoveryEngine` journal state, `ResourceGovernor` budgets, `EvidenceLedger`, `VerificationReport`, and `SafetyKernel` boundaries).

---

## Interactive Approvals, Artifact Downloads & Run History (Checkpoint 13)

- **Interactive Human Approvals (`src/lib/approvals/{schemas,approval-read-model,approval-api-service}.ts`, `src/app/api/runs/[id]/approvals/`, `src/components/approvals/`):**
  - `GET /api/runs/[id]/approvals` & `POST /api/runs/[id]/approvals/[approvalId]/decision`: Enforces signed `das_demo_session` identity, `validateRequestOrigin`, strict client payload validation (rejecting server-controlled keys such as `ownerId`, `storage_reference`, `targetResource`, `protectedAction`, `actionHash`, or `permissions`), non-disclosing `404` owner isolation, expiration enforcement, and atomic replay/concurrency `409` guards.
  - Reuses `CoreAgentOrchestrator.resolveApproval`, `HumanApprovalEngine`, `ProtectedActionExecutor`, and `resume_run_from_approval` PostgreSQL RPCs: **Reject** preserves the artifact and records the rejected hash to block duplicate model proposals; **Review and Approve** opens an accessible confirmation dialog (`Cancel (Keep Artifact)` focused initially, Escape cancels safely) before executing `delete_artifact` once in private Storage and marking metadata `deleted`.
  - **Uncertain / Interrupted Execution:** Handles `outcome_unknown` / `failed` executions explicitly without blind replay, pausing the run for manual verification rather than silently continuing autonomous steps.
  - **Read-Only Audit Trail:** `SafetyPanel` (`Verify` tab) renders persisted `ApprovalHistory` decisions and execution outcomes.
- **Private Artifact Downloads (`src/lib/artifacts/download-service.ts`, `src/app/api/artifacts/[artifactId]/download/route.ts`, `src/components/artifacts/`):**
  - Streams authorized `.xlsx` (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`) and `.md` (`text/markdown; charset=utf-8`) objects directly from private Supabase Storage (`artifacts` bucket remains private) with sanitized `Content-Disposition: attachment` headers, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `410` rejection for `deleted` artifacts, and `404` cross-session isolation.
  - Keeps `VerificationReport` structural status distinct from research claim completion and enables downloading ready artifacts from partial runs while hiding download controls for `deleted` records.
- **Persistent Run History & Navigation (`src/lib/runs/history-read-model.ts`, `src/app/(app)/history/`, `src/components/history/`, `src/components/dashboard/recent-activity.tsx`, `src/components/layout/navigation.ts`):**
  - Added `/history` (`Activity → History` + `Build → Agent Studio`) backed by owner-scoped queries filtered by Agent, Status, and Search with pagination, preserving immutable `agent_definition_snapshot` names/formats even after agent edits and opening `/workspace/[agentId]?runId=[runId]` cleanly without auto-restarting terminal runs. Connected `"View History"` and `"Open Run"` actions directly on Dashboard recent activity.

---

## Final Engineering Evidence

| Evidence type | Result | Command or source |
| --- | --- | --- |
| Unit tests (mocked providers and tools) | 236 passing tests in 36 files | `npm test` |
| Controlled evaluation blocks | 11 passing | `npm run test:evaluation` |
| Supabase integration suites (real database and private Storage) | 9 passing suites | `npm run test:integration` and the eight route-specific suites listed in [Available npm Scripts](#available-npm-scripts) |
| Browser end-to-end tests | 13 passing | `npm run test:e2e` |
| ESLint | Pass, no warnings | `npm run lint` |
| TypeScript | Pass | `npm run typecheck` |
| Production build | Pass, 17 route entries | `npm run build` |
| Independent AI-assisted QA | Three rounds (Round 1 defects `QA-01`–`QA-05`, Round 2 `R2-01`–`R2-08`, Round 3 `R3-01`–`R3-06`) | [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md), [docs/ROUND3_HOTFIX_REPORT.md](docs/ROUND3_HOTFIX_REPORT.md) |
| Local live executions (real Gemini and Tavily) | One controlled Markdown run ended `completed` with 7/7 criteria; one 744-character scholarship run ended `partially_completed` with 3/4 criteria and a 3-sheet workbook | [docs/ROUND3_HOTFIX_REPORT.md](docs/ROUND3_HOTFIX_REPORT.md) |
| Public production checks | `/api/health` and `/api/session` return 200; `/`, `/dashboard`, `/agents`, `/templates`, `/templates/scholarship-discovery`, `/studio/new` and `/history` return 200 | `https://dynamic-agent-studio.vercel.app` |
| Genuine human validation | Not performed | — |

How to read this table:

- **Controlled tests** use mocked AI providers and mocked web tools. They prove deterministic logic, schemas, budgets and verification rules. They do not prove live model behaviour.
- **Integration suites** use a real Supabase database and the real private Storage bucket, with fixture AI and Tavily responses.
- **Local live executions** used real Gemini and Tavily calls on the developer machine. They were run once per case and were not restarted to obtain a better result.
- **Production testing** covers health, session and page loading of the deployed revision. Live research on production is limited by external provider quota and was not repeated.
- **Human validation** is still missing. No human participant has run the workflow, and no time saving has been measured.

---

## AI and Technology Disclosure

### Libraries and Services

| Technology | Role in this project |
| --- | --- |
| Next.js `16.5.1` | Application framework (App Router, server components, route handlers) |
| React `19.3.1` | User interface rendering |
| TypeScript `5.x` | Typed application and test code |
| Tailwind CSS `4.3.3` | Styling system and design tokens |
| shadcn/ui (`base-nova`) | UI primitives (button, card, dialog, tabs, sheet, tooltip, and others) |
| Base UI (`@base-ui/react`) | Accessible primitive behaviour behind the shadcn/ui components |
| Anime.js `5.0.1` | Scoped entrance transitions with `prefers-reduced-motion` support |
| Supabase | PostgreSQL database, migrations, atomic RPCs, and private Storage bucket |
| Google Gemini (`@google/genai`) | Reasoning and structured output (`gemini-3.5-flash-lite`) |
| Tavily | Web search and webpage extraction APIs |
| ExcelJS `4.4.0` | In-memory `.xlsx` workbook generation and verification |
| Zod `4.6.7` | Runtime schema validation for inputs, outputs and tool arguments |
| Vitest `5.1.2` | Unit, integration and controlled evaluation tests |
| Playwright `1.66.0` | Browser end-to-end tests |
| Vercel | Hosting and deployment of the `main` branch |

### AI-Assisted Development and Testing Resources

AI assistants were used to write code, tests, migrations and documentation, and to review and audit the result. The resources used were Google Antigravity, ChatGPT, Codex, DeepSeek and ChatGPT Dot.

What the repository records separately:

- **ChatGPT Dot** performed the three independent QA evaluations. Its Round 1, Round 2 and Round 3 defect reports are preserved in [docs/](docs).
- **Codebuff** is recorded as the implementation assistant in the commit footers of the release commits.
- The other assistants were used for review, analysis and drafting. Their individual contributions are not separated in the commit history.

Limits of this disclosure:

- No AI assistant performed human-participant validation.
- No AI assistant measured time savings.
- Reported test counts come from the commands in [Final Engineering Evidence](#final-engineering-evidence), not from any AI summary.

---

## Dependency History

- Code, migrations, fixtures, tests, and documentation were developed with AI engineering assistance during Edvinci AI Hackathon 2026.
- Checkpoint 04 added `exceljs` (`4.4.0`) for in-memory XLSX workbook generation and used native server-side `fetch` for Tavily REST APIs.
- Checkpoint 10 added `animejs` (`^5.0.1`) for scoped, reduced-motion-aware UI transitions alongside shadcn/ui `separator`, `skeleton`, `sheet`, and `tooltip` primitives.
- Checkpoint 11 added shadcn/ui `base-nova` primitives (`input`, `textarea`, `label`, `select`, `switch`, `checkbox`, `alert`, `dialog`) generated via `npx shadcn@latest add`.
- Checkpoint 12 added shadcn/ui `base-nova` primitives (`tabs`, `progress`, `scroll-area`) generated via `npx shadcn@latest add`.
- Checkpoint 14 documented full end-to-end QA, security audit results, defect fixes, and the real-user validation plan in [docs/INTEGRATION_TEST_REPORT.md](docs/INTEGRATION_TEST_REPORT.md) with zero new product dependencies.
