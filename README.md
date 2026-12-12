# Dynamic AI Agent Studio

> **You define the agent. We make it reliable.**

Built for **Edvinci AI Hackathon 2026** — **Problem Statement PS-04**: *Build an AI agent that finishes a real task for a real person.*

---

## Project Overview

**Dynamic AI Agent Studio** is a no-code platform for creating, customizing, saving, and running specialized AI agents powered by a shared, reliability-first execution harness. Rather than forcing users to pick manual plan or execution modes, the platform's harness is designed to determine its execution strategy automatically while handling context, recovery, checkpoints, and verification.

## Core Product Pillars

1. **Dynamic AI Agent Studio** *(Planned UI — Persistence Foundation Ready)*
   A no-code interface where users define, customize, persist, and execute specialized AI agents without writing orchestration code.
2. **Dynamic AI Harness** *(Planned Execution Engine — Schema & Contracts Ready)*
   A shared execution engine providing adaptive context management, dynamic tool selection, loop prevention, failure recovery, persistent checkpoints, resource budgeting, safety controls, and evidence-based verification.
3. **Scholarship Discovery Agent** *(Planned Flagship Agent)*
   Our flagship end-to-end agent operating on the shared harness to search live scholarship sources, analyze student eligibility, verify findings against real sources, and generate downloadable scholarship spreadsheets.

---

## Runtime Requirements

- **Target Runtime (Vercel & Production):** Node.js **24.x LTS** (configured in [package.json](package.json) `engines.node` and [.nvmrc](.nvmrc)).
- **Package Manager:** `npm` (lockfile preserved in `package-lock.json`).
- **Local Note:** If your local machine is running another Node major version (for example, `v26.13.0`), install/switch to Node 24 LTS via `nvm-windows` or Node.js 24 LTS installer to match the Vercel runtime identically.

---

## Technology Stack

### Installed & Implemented (Checkpoints 01–02)
- **Framework:** Next.js `16.5.1` (App Router, `src/` directory, `src/proxy.ts`)
- **UI & Styling:** React `19.3.1`, TypeScript `5.x`, Tailwind CSS `4.3.3`, shadcn/ui (`base-nova`), Lucide React `1.90.0`
- **Database & Security:** `@supabase/supabase-js` `2.120.0`, `server-only` `0.0.1`, Zod `4.6.7`, Supabase PostgreSQL 17
- **Testing & Quality:** Vitest `5.1.2`, Playwright `1.66.0`, ESLint `9.39.5`

### Planned for Subsequent Checkpoints
- **AI & Research:** Google Gen AI SDK, Gemini API, Tavily Search and Extract APIs
- **Spreadsheet Export:** ExcelJS

---

## Local Installation

```bash
git clone https://github.com/ManyaBhasvar/LabStudios.git
cd LabStudios
npm install
```

---

## Supabase & Environment Configuration

### 1. Create / Locate Your Supabase Project
Checkpoint 02 targets Supabase project **`dynamic-agent-studio`** (`ap-south-1`, ref `vtmquogjvkiiobtzoijc`).

From **Supabase Dashboard -> Project Settings -> API Keys**, collect:
- `NEXT_PUBLIC_SUPABASE_URL` (`https://vtmquogjvkiiobtzoijc.supabase.co`)
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`)
- `SUPABASE_SECRET_KEY` (`sb_secret_...`, server-side only)

### 2. Configure `.env.local`
Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Populate `.env.local` (never commit `.env.local` or paste secrets into source/chat):

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://vtmquogjvkiiobtzoijc.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
SUPABASE_SECRET_KEY=<your-secret-key>
# Legacy fallback (supported server-side only when SUPABASE_SECRET_KEY is unset):
# SUPABASE_SERVICE_ROLE_KEY=

# Demo Session Security (minimum 32 characters)
DEMO_SESSION_SECRET=<generate-a-random-64-char-hex-secret>

# AI Provider — Future Checkpoint (not required yet)
GEMINI_API_KEY=
GEMINI_MODEL_ID=

# Web Research — Future Checkpoint (not required yet)
TAVILY_API_KEY=

# Application
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

You can generate a strong `DEMO_SESSION_SECRET` locally with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

> **Note:** Unit tests (`npm run test`), linting, type checking, `npm run build`, and baseline Playwright smoke checks run without external credentials. Database integration tests (`npm run test:integration`) and healthy `GET /api/health` responses require valid Supabase credentials in `.env.local`.

---

## Database Architecture & Migrations

Version-controlled SQL migrations live in `supabase/migrations/`:

1. `supabase/migrations/202612120001_initial_schema.sql` — Creates the 8 core tables (`agents`, `runs`, `run_steps`, `run_events`, `checkpoints`, `evidence`, `artifacts`, `approvals`), composite ownership foreign keys, unique step/event/checkpoint sequence constraints, non-negative counter checks, immutable `runs.agent_definition_snapshot` trigger, indexes, RLS enforcement, and `PUBLIC`/`anon`/`authenticated` privilege revocation.
2. `supabase/migrations/202612120002_harden_function_search_path.sql` — Locks trigger function `search_path = ''`.

To apply migrations manually via Supabase SQL Editor or Supabase CLI:

```bash
supabase link --project-ref vtmquogjvkiiobtzoijc
supabase db push
```

Or execute the SQL files in order inside **Supabase Dashboard -> SQL Editor**.

---

## Demo-Session & Security Architecture

- **Isolated Anonymous Workspaces:** Each visitor is assigned a cryptographically random UUID `ownerId` stored inside an HMAC-SHA256 signed, expiring (`7d`) `HttpOnly`, `SameSite=Lax` cookie (`das_demo_session`, `Secure` in production) via `src/proxy.ts` and `GET /api/session`.
- **No Shared Caching on Sessions:** Session endpoints and proxy session responses set `Cache-Control: private, no-store, max-age=0` and `Vary: Cookie`.
- **Origin Validation:** State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) are validated against `Origin` / `Referer` using `validateRequestOrigin`.
- **Server-Side Isolation:** All 8 tables enable RLS with zero permissive `anon`/`authenticated` policies and revoked table grants. Server-side queries use `SUPABASE_SECRET_KEY` (with `server-only` import guards) and enforce `owner_id` filtering on every operation rather than trusting client-supplied IDs.
- **Sanitized Errors:** `sanitizeDatabaseError` maps PostgreSQL codes safely without leaking credentials, connection strings, or raw stack traces.

---

## Infrastructure Health Endpoint

`GET /api/health` performs a bounded-timeout (`4000ms`) query across all 8 required tables:
- Returns **HTTP 200** with `{ status: "healthy", checks: { database: "connected", schema: "ready" }, checkedAt }` only when database connectivity and all 8 tables are verified.
- Returns **HTTP 503** when configuration is incomplete or the database is unreachable.
- Never exposes credentials or reports unimplemented providers (Gemini / Tavily).

---

## Available npm Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `npm run dev` | Start the Next.js development server |
| `build` | `npm run build` | Create an optimized production build |
| `start` | `npm run start` | Serve the production build |
| `lint` | `npm run lint` | Run ESLint across the repository |
| `typecheck` | `npm run typecheck` | Run TypeScript compiler checks (`tsc --noEmit`) |
| `test` | `npm run test` | Run Vitest unit tests (`tests/unit`) |
| `test:watch` | `npm run test:watch` | Run Vitest in watch mode |
| `test:integration` | `npm run test:integration` | Run live Supabase integration tests (`tests/integration`) |
| `test:e2e` | `npm run test:e2e` | Run Playwright smoke tests (`tests/e2e`) |

---

## Deployment Instructions (Vercel)

1. Import `https://github.com/ManyaBhasvar/LabStudios` in the **Vercel Dashboard** (or authenticate via `npx vercel login` and run `npx vercel --prod`).
2. Keep the repository root (`./`) as the Next.js Root Directory and Node.js **24.x** runtime (automatically read from `package.json` / `.nvmrc`).
3. Configure production Environment Variables in Vercel:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY`
   - `DEMO_SESSION_SECRET`
   - `NEXT_PUBLIC_APP_URL` (your production `https://...vercel.app` URL)
4. Verify after deployment:
   - Landing page `/` loads with zero console errors.
   - `GET /api/health` returns HTTP `200` with `database: "connected"` and `schema: "ready"`.
   - `GET /api/session` issues distinct `HttpOnly` `das_demo_session` cookies across separate browser sessions.

---

## Current Development Status & Known Limitations

- **Checkpoint 01 (Completed):** Next.js + TypeScript + Tailwind CSS + shadcn/ui foundation, modular directory layout, dark design system, landing page, unit/E2E smoke tests, and GitHub setup.
- **Checkpoint 02 (Database & Infrastructure Ready; Pending Vercel Auth & Local `.env.local` Secret Key):**
  - Implemented Node 24 LTS runtime config, Zod env separation, server/public Supabase clients, HMAC-signed demo-session system, 8-table SQL migrations (applied to Supabase `vtmquogjvkiiobtzoijc`), ownership-scoped persistence helpers, `GET /api/health`, `GET /api/session`, unit tests, and integration tests.
  - Pending user steps: populate `SUPABASE_SECRET_KEY` and `DEMO_SESSION_SECRET` in `.env.local` (to run `npm run test:integration` locally) and authenticate/connect Vercel for live deployment.
- **Not Yet Implemented:** Agent Studio UI, Dynamic Harness runtime engine, Gemini/Tavily integrations, Scholarship Discovery Agent, ExcelJS export, background workers.

See [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md) for detailed status and verification logs.

---

## AI Assistant & Dependency Disclosure

- Code, migrations, tests, and documentation were developed with AI engineering assistance during Edvinci AI Hackathon 2026.
- Checkpoint 02 added `@supabase/supabase-js` (`2.120.0`) and `server-only` (`0.0.1`) to the Checkpoint 01 foundation.
