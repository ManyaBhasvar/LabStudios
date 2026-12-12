# Build Status — Dynamic AI Agent Studio

**Project:** Dynamic AI Agent Studio  
**Event:** Edvinci AI Hackathon 2026 — Problem Statement PS-04  
**Last Updated:** 2026-12-12

---

## Checkpoint Status

| Checkpoint | Name | Status | Notes |
| --- | --- | --- | --- |
| Checkpoint 01 | Project Initialization and GitHub Repository Setup | Completed | Foundation, QA checks, and GitHub repo `ManyaBhasvar/LabStudios` verified |
| Checkpoint 02 | Database, Environment and Deployment | Completed | Runtime config (`24.x`), env validation, demo-session isolation, 8-table Supabase schema & migrations applied, `/api/health` + `/api/session`, unit/integration/E2E tests passed, and deployed to `https://dynamic-agent-studio.vercel.app` |
| Checkpoint 03+ | Agent Studio, Dynamic AI Harness & Scholarship Discovery Agent | Not Started | Deferred to subsequent checkpoints |

---

## Checkpoint 02 — Implemented Scope

- **Runtime Standardization:** Added `.nvmrc` (`24`) and `"engines": { "node": "24.x" }` in `package.json`; configured Vercel project `nodeVersion` to `24.x`.
- **Dependencies:** Added `@supabase/supabase-js` (`2.120.0`) and `server-only` (`0.0.1`).
- **Environment Separation:** Implemented `src/lib/env/public.ts` and `src/lib/env/server.ts` (`server-only` protected), preferring `SUPABASE_SECRET_KEY` with documented `SUPABASE_SERVICE_ROLE_KEY` fallback, strict `DEMO_SESSION_SECRET` (>= 32 chars) validation, and zero requirement for Gemini/Tavily keys.
- **Demo-Session System:** Implemented HMAC-SHA256 signed `HttpOnly` `SameSite=Lax` (`Secure` in production) session cookies in `src/lib/session/demo-session.ts`, `src/proxy.ts`, and `GET /api/session`, with `Cache-Control: private, no-store, max-age=0` and `validateRequestOrigin` CSRF origin validation.
- **Database Schema & Migrations:** Authored and applied to Supabase project `dynamic-agent-studio` (`vtmquogjvkiiobtzoijc`, `ap-south-1`):
  - `supabase/migrations/202612120001_initial_schema.sql`: `agents`, `runs`, `run_steps`, `run_events`, `checkpoints`, `evidence`, `artifacts`, `approvals`, composite ownership FKs, unique sequence constraints, immutable `runs.agent_definition_snapshot` trigger, indexes, RLS enabled, and `PUBLIC`/`anon`/`authenticated` access revoked.
  - `supabase/migrations/202612120002_harden_function_search_path.sql`: `SET search_path = ''` on trigger functions (`0` Security Advisor warnings).
- **Persistence & Health API:** Implemented typed contracts in `src/types/{agent,run,evidence,artifact,approval}.ts`, sanitized DB errors (`src/lib/database/errors.ts`), ownership-scoped helpers (`src/lib/database/{ownership,agents,runs}.ts`), and bounded-timeout `GET /api/health` (`src/lib/database/health.ts`, `src/app/api/health/route.ts`).
- **Vercel Production Deployment:** Deployed `ManyaBhasvar/LabStudios` (`main`) to `https://dynamic-agent-studio.vercel.app` (project `prj_DbY5Gzfe2gX64kRgRwO5W8huYiR9`, Node.js `24.x`).

---

## Technical Decisions

1. **Next.js 16 `src/proxy.ts` Convention:** Used `src/proxy.ts` instead of deprecated `middleware.ts`, issuing/refreshing signed demo-session cookies only when `DEMO_SESSION_SECRET` is configured (never falling back to hardcoded secrets).
2. **`server-only` + Vitest Alias:** Protected server modules (`env/server.ts`, `supabase/server.ts`, `session/demo-session.ts`, `database/*`) with `import "server-only"`, while mapping `server-only` to `empty.js` inside `vitest.config.mts` and `vitest.integration.config.mts` so Node test runners can import server modules cleanly.
3. **Separate Integration Test Config:** Added `vitest.integration.config.mts` (loading `.env.local` if present) and `npm run test:integration` so unit tests (`npm run test`) remain credential-free while real DB tests run explicitly against Supabase.
4. **Deny-by-Default RLS:** Enabled RLS with zero permissive policies and explicit `REVOKE ALL` from `PUBLIC, anon, authenticated`; all reads/writes occur server-side with `SUPABASE_SECRET_KEY` and explicit `owner_id` enforcement.

---

## Verification, Migration & Deployment Status

- **Supabase Migrations:** Both `initial_schema` (`20261212055049`) and `harden_function_search_path` applied to `vtmquogjvkiiobtzoijc`; `list_tables` confirmed all 8 tables (`rls_enabled: true`); `execute_sql` verified `anon`/`authenticated` `SELECT` denied and DB constraints active; Security Advisor returned `0` warnings.
- **Unit Tests (`npm run test`):** 4 files, 18 tests passed (`app-config`, `env`, `demo-session`, `database-contracts`).
- **Real Database Integration Tests (`npm run test:integration`):** 1 file, 2 tests passed against live Supabase (`vtmquogjvkiiobtzoijc`), verifying `/api/health` readiness, `anon` key RLS denial, owner isolation, cross-owner FK rejection, immutable `runs.agent_definition_snapshot`, and unique sequence enforcement.
- **E2E Smoke Tests (`npm run test:e2e`):** 3 Chromium tests passed against local server with `.env.local` (landing page, `/api/health` HTTP `200`, `/api/session` workspace isolation + `HttpOnly` cookie).
- **Live Vercel Verification (`https://dynamic-agent-studio.vercel.app`):**
  - `/` returned HTTP `200` with title, tagline, and zero secret leaks.
  - `/api/health` returned HTTP `200` (`status: "healthy"`, `database: "connected"`, `schema: "ready"`).
  - `/api/session` issued `HttpOnly; Secure; SameSite=Lax` `das_demo_session` cookies with `Cache-Control: private, no-store, max-age=0`, preserved workspace IDs across repeat requests, and isolated distinct sessions.
- **Local Node Note:** Local checks executed on Node `v26.13.0` while production Vercel deployment runs on Node `24.x`.

---

## Known Notes & Next Checkpoint

- **Checkpoint 03+ (Out of Scope for Checkpoint 02):** Gemini API integration, Tavily web research integration, Dynamic AI Harness engines, no-code Agent Studio UI, Scholarship Discovery Agent, and ExcelJS spreadsheet export.
