# Dynamic AI Agent Studio

> **You define the agent. We make it reliable.**

Built for **Edvinci AI Hackathon 2026** — **Problem Statement PS-04**: *Build an AI agent that finishes a real task for a real person.*

**Live Deployment:** https://dynamic-agent-studio.vercel.app

---

## Project Overview

**Dynamic AI Agent Studio** is a no-code platform for creating, customizing, saving, and running specialized AI agents powered by a shared, reliability-first execution harness. Rather than forcing users to pick manual plan or execution modes, the platform's harness is designed to determine its execution strategy automatically while handling context, recovery, checkpoints, and verification.

## Core Product Pillars

1. **Dynamic AI Agent Studio** *(Planned UI — Persistence & Orchestrator Foundation Ready)*
   A no-code interface where users define, customize, persist, and execute specialized AI agents without writing orchestration code.
2. **Dynamic AI Harness** *(Core Orchestrator Operational — Advanced Harness Engines Planned)*
   A shared execution engine providing automatic internal planning, bounded lease-and-advance execution, resource budgeting, checkpointing, and evidence-aware completion verification. Advanced adaptive context management, loop prevention, crash recovery, and compiler stages belong to subsequent checkpoints.
3. **Scholarship Discovery Agent** *(Planned Flagship Agent)*
   Our flagship end-to-end agent operating on the shared harness to search live scholarship sources, analyze student eligibility, verify findings against real sources, and generate downloadable scholarship spreadsheets.

---

## Runtime Requirements

- **Target Runtime (Vercel & Production):** Node.js **24.x LTS** (configured in [package.json](package.json) `engines.node` and [.nvmrc](.nvmrc)).
- **Package Manager:** `npm` (lockfile preserved in `package-lock.json`).
- **Local Note:** If your local machine is running another Node major version (for example, `v26.13.0`), install/switch to Node 24 LTS via `nvm-windows` or the Node.js 24 LTS installer to match the Vercel runtime identically.

---

## Technology Stack

### Installed & Implemented (Checkpoints 01–04)
- **Framework:** Next.js `16.5.1` (App Router, `src/` directory, `src/proxy.ts`)
- **UI & Styling:** React `19.3.1`, TypeScript `5.x`, Tailwind CSS `4.3.3`, shadcn/ui (`base-nova`), Lucide React `1.90.0`
- **Database & Private Storage:** `@supabase/supabase-js` `2.120.0`, `server-only` `0.0.1`, Zod `4.6.7`, Supabase PostgreSQL 17, Supabase private Storage bucket (`artifacts`)
- **AI & Tooling:** `@google/genai` `3.9.0`, Tavily Search & Extract REST APIs (server-side `fetch`), `exceljs` `4.4.0`
- **Testing & Quality:** Vitest `5.1.2`, Playwright `1.66.0`, ESLint `9.39.5`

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
| `test:integration:agent-live` | `npm run test:integration:agent-live` | Run opt-in end-to-end live agent execution test (Gemini, Tavily, ExcelJS, Supabase) |
| `test:e2e` | `npm run test:e2e` | Run Playwright smoke tests (`tests/e2e`) |

---

## Current Development Status & Known Limitations

- **Checkpoint 01 (Completed):** Project foundation, modular structure, dark theme, landing page, unit/E2E smoke tests, GitHub repository.
- **Checkpoint 02 (Completed):** Node `24.x` config, Zod env separation, 8-table Supabase schema & migrations (`vtmquogjvkiiobtzoijc`), HMAC-signed demo sessions, `GET /api/health`, `GET /api/session`, DB integration tests, and live Vercel deployment (`https://dynamic-agent-studio.vercel.app`).
- **Checkpoint 03 (Completed):** `@google/genai` `3.9.0`, AI Gateway, Gemini adapter, model registry, Zod structured output, `agentDecisionSchema`, resilience/error normalization, and live Gemini verification on `gemini-3.5-flash-lite`.
- **Checkpoint 04 (Completed):** `exceljs` `4.4.0` installed, private `artifacts` Storage bucket migration applied, `ToolRegistry`, `ToolGateway`, all 6 tools, Tavily fixtures, mocked tool unit tests, live Supabase private artifact storage integration test passing, and live Tavily Search & Extract integration test (`npm run test:integration:tavily`) passing (`TAVILY_API_KEY` configured in `.env.local` and Vercel).
- **Checkpoint 05 (Completed):** `CoreAgentOrchestrator`, PostgreSQL RPC lease/commit migration (`202612120004`), task analysis and automatic planning, state machine, deterministic budget guard, completion gate, database persistence modules, orchestrator unit/integration tests, and verified end-to-end live agent run (`npm run test:integration:agent-live`).
- **Not Yet Implemented:** Dynamic Harness advanced engines (adaptive context compression, advanced loop prevention, crash recovery, resource governor, compiler), full approval execution lifecycle, Agent Studio UI, workspace/inspector UI, public agent execution API routes, and Scholarship Discovery Agent workflow.

See [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md) for detailed checkpoint tracking.

---

## AI Assistant & Dependency Disclosure

- Code, migrations, fixtures, tests, and documentation were developed with AI engineering assistance during Edvinci AI Hackathon 2026.
- Checkpoint 04 added `exceljs` (`4.4.0`) for in-memory XLSX workbook generation and used native server-side `fetch` for Tavily REST APIs.
