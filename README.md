# Dynamic AI Agent Studio

> **You define the agent. We make it reliable.**

Built for **Edvinci AI Hackathon 2026** — **Problem Statement PS-04**: *Build an AI agent that finishes a real task for a real person.*

**Live Deployment:** https://dynamic-agent-studio.vercel.app

---

## Project Overview

**Dynamic AI Agent Studio** is a no-code platform for creating, customizing, saving, and running specialized AI agents powered by a shared, reliability-first execution harness. Rather than forcing users to pick manual plan or execution modes, the platform's harness is designed to determine its execution strategy automatically while handling context, recovery, checkpoints, and verification.

## Core Product Pillars

1. **Dynamic AI Agent Studio** *(Planned UI — Persistence Foundation Ready)*
   A no-code interface where users define, customize, persist, and execute specialized AI agents without writing orchestration code.
2. **Dynamic AI Harness** *(Planned Execution Engine — Gateway & Schema Ready)*
   A shared execution engine providing adaptive context management, dynamic tool selection, loop prevention, failure recovery, persistent checkpoints, resource budgeting, safety controls, and evidence-based verification.
3. **Scholarship Discovery Agent** *(Planned Flagship Agent)*
   Our flagship end-to-end agent operating on the shared harness to search live scholarship sources, analyze student eligibility, verify findings against real sources, and generate downloadable scholarship spreadsheets.

---

## Runtime Requirements

- **Target Runtime (Vercel & Production):** Node.js **24.x LTS** (configured in [package.json](package.json) `engines.node` and [.nvmrc](.nvmrc)).
- **Package Manager:** `npm` (lockfile preserved in `package-lock.json`).
- **Local Note:** If your local machine is running another Node major version (for example, `v26.13.0`), install/switch to Node 24 LTS via `nvm-windows` or the Node.js 24 LTS installer to match the Vercel runtime identically.

---

## Technology Stack

### Installed & Implemented (Checkpoints 01–03)
- **Framework:** Next.js `16.5.1` (App Router, `src/` directory, `src/proxy.ts`)
- **UI & Styling:** React `19.3.1`, TypeScript `5.x`, Tailwind CSS `4.3.3`, shadcn/ui (`base-nova`), Lucide React `1.90.0`
- **Database & Security:** `@supabase/supabase-js` `2.120.0`, `server-only` `0.0.1`, Zod `4.6.7`, Supabase PostgreSQL 17
- **AI Provider SDK:** `@google/genai` `3.9.0` (official Google Gen AI SDK)
- **Testing & Quality:** Vitest `5.1.2`, Playwright `1.66.0`, ESLint `9.39.5`

### Planned for Subsequent Checkpoints
- **Web Research:** Tavily Search and Extract APIs
- **Spreadsheet Export:** ExcelJS

---

## Unified AI Gateway & Gemini Integration (Checkpoint 03)

### Architecture
The server-only AI communication layer (`src/providers/` and `src/lib/env/ai.ts`) is isolated from scholarship logic, Agent Studio UI, Tavily web search, database state, and future harness orchestration:
- `src/lib/env/ai.ts` — Zod validation for server-only `GEMINI_API_KEY` and `GEMINI_MODEL_ID` (never required at build time; validated only when AI operations or explicit checks run).
- `src/providers/types.ts` — Provider-independent `AIProvider` interface (`generateText`, `generateStructured`, `listModels`), `AIRequest`, `StructuredAIRequest`, `AIResponse`, `AIUsageMetadata`, and `AIModelDescriptor`.
- `src/providers/schemas.ts` — Request validation, Zod-to-Gemini JSON Schema conversion (`zodSchemaToProviderJsonSchema`), and the strict future `agentDecisionSchema` (`call_tool`, `ask_user`, `finish` proposal contract only — no execution in Checkpoint 03).
- `src/providers/errors.ts` — Normalized `AIProviderError` across 13 error codes (`CONFIGURATION_ERROR`, `AUTHENTICATION_ERROR`, `MODEL_UNAVAILABLE`, `INVALID_REQUEST`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `PROVIDER_UNAVAILABLE`, `REQUEST_TIMEOUT`, `REQUEST_CANCELLED`, `INVALID_MODEL_OUTPUT`, `CONTENT_BLOCKED`, `OUTPUT_TRUNCATED`, `UNKNOWN_PROVIDER_ERROR`) with key/token redaction and retryability flags.
- `src/providers/resilience.ts` — Bounded request deadline, combined caller/deadline `AbortSignal`, abortable jittered backoff, `Retry-After` handling, and max 1 retry enforcement.
- `src/providers/gemini.ts` — `@google/genai` adapter implementing `AIProvider` with `httpOptions.retryOptions.attempts = 1` (preventing stacked SDK retries), no automatic tool execution, strict blocked/truncated/empty output detection, and real `usageMetadata` extraction (`null` when unavailable).
- `src/providers/model-registry.ts` — Tracks `configured`, `discovered_unverified`, and `verified` model states; never silently switches models on failure.
- `src/providers/registry.ts` & `src/providers/gateway.ts` — Provider registry and `AIGateway` facade.

### Timeout, Retry, Cancellation & Token Usage
- **Timeout & Retry:** Requests default to `30_000ms` (configurable `100ms–120_000ms`) and perform at most **1 retry** for genuinely transient failures (`RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `REQUEST_TIMEOUT`) within the remaining deadline. Quota exhaustion (`QUOTA_EXCEEDED`), invalid credentials (`AUTHENTICATION_ERROR`), invalid requests, and cancellations are never retried.
- **Cancellation Limitations:** Caller `AbortSignal` immediately cancels pending waits/backoff and aborts the local HTTP request, returning `REQUEST_CANCELLED`. However, per `@google/genai` SDK semantics, client-side `AbortSignal` cannot guarantee cancellation of an already-dispatched upstream request on Google's servers or prevent upstream billing for that request.
- **Token Usage Tracking:** Extracts actual `inputTokens`, `outputTokens`, `totalTokens`, and optional `thoughtsTokens`/`cachedInputTokens` from Gemini `usageMetadata`; returns `null` when unavailable and never fabricates counts.

### Security Boundaries
- `GEMINI_API_KEY` and `GEMINI_MODEL_ID` are server-only (`import "server-only"`), never prefixed with `NEXT_PUBLIC_`, and never exposed in errors, logs, or API responses.
- No public text-generation endpoint or AI playground exists; neither `/` nor `GET /api/health` calls Gemini.

---

## Local Installation & Environment Setup

```bash
git clone https://github.com/ManyaBhasvar/LabStudios.git
cd LabStudios
npm install
cp .env.example .env.local
```

### Obtaining and Configuring Gemini Credentials
1. Open [Google AI Studio](https://aistudio.google.com/) and generate a Gemini API key.
2. Choose a stable model available to your account (for example, `gemini-3.8-flash` or `gemini-3.5-flash-lite`).
3. Add them to your gitignored `.env.local` (and Vercel project environment variables for production):

```env
GEMINI_API_KEY=<your-google-ai-studio-api-key>
GEMINI_MODEL_ID=gemini-3.8-flash
```

*(See `.env.example` for Supabase, `DEMO_SESSION_SECRET`, and `NEXT_PUBLIC_APP_URL` variables.)*

---

## Available npm Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `npm run dev` | Start the Next.js development server |
| `build` | `npm run build` | Create an optimized production build |
| `start` | `npm run start` | Serve the production build |
| `lint` | `npm run lint` | Run ESLint across the repository |
| `typecheck` | `npm run typecheck` | Run TypeScript compiler checks (`tsc --noEmit`) |
| `test` | `npm run test` | Run Vitest unit tests (`tests/unit`, mocked SDK, no live quota) |
| `test:watch` | `npm run test:watch` | Run Vitest in watch mode |
| `test:integration` | `npm run test:integration` | Run live Supabase database integration tests |
| `test:integration:gemini` | `npm run test:integration:gemini` | Run opt-in live Gemini API integration test (`GEMINI_API_KEY` + `GEMINI_MODEL_ID` required) |
| `test:e2e` | `npm run test:e2e` | Run Playwright smoke tests (`tests/e2e`) |

---

## Current Development Status

- **Checkpoint 01 (Completed):** Project foundation, modular structure, dark theme, landing page, unit/E2E smoke tests, GitHub repository.
- **Checkpoint 02 (Completed):** Node `24.x` config, Zod env separation, 8-table Supabase schema & migrations (`vtmquogjvkiiobtzoijc`), HMAC-signed demo sessions, `GET /api/health`, `GET /api/session`, integration tests, and live Vercel deployment (`https://dynamic-agent-studio.vercel.app`).
- **Checkpoint 03 (Partially Completed — Blocked on Live Gemini Credentials):** `@google/genai` `3.9.0` installed, provider-independent AI Gateway, Gemini adapter, model registry, Zod structured output, future decision contract, error/timeout/retry/cancellation handling, and 18 new mocked unit tests all passing. Live Gemini integration verification (`npm run test:integration:gemini`) awaits `GEMINI_API_KEY` and `GEMINI_MODEL_ID` in `.env.local` and Vercel.
- **Not Yet Implemented:** Tavily search/extract, Tool Registry execution, Dynamic AI Harness engines, Agent Studio UI, Scholarship Discovery Agent, ExcelJS export.

See [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md) for detailed checkpoint verification records.

---

## AI Assistant & Dependency Disclosure

- Code, migrations, tests, and documentation were developed with AI engineering assistance during Edvinci AI Hackathon 2026.
- Checkpoint 03 added `@google/genai` (`3.9.0`) as the official Gemini SDK without introducing orchestration frameworks like LangChain or LangGraph.
