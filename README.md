# Dynamic AI Agent Studio

> **You define the agent. We make it reliable.**

Built for **Edvinci AI Hackathon 2026** — **Problem Statement PS-04**: *Build an AI agent that finishes a real task for a real person.*

---

## Project Overview

**Dynamic AI Agent Studio** is a no-code platform for creating, customizing, saving, and running specialized AI agents powered by a shared, reliability-first execution harness. Rather than forcing users to pick manual plan or execution modes, the platform's harness is designed to determine its execution strategy automatically while handling context, recovery, checkpoints, and verification.

## Core Product Pillars (Planned Architecture)

1. **Dynamic AI Agent Studio** *(Planned)*
   A no-code interface where users define, customize, persist, and execute specialized AI agents without writing orchestration code.
2. **Dynamic AI Harness** *(Planned)*
   A shared execution engine providing adaptive context management, dynamic tool selection, loop prevention, failure recovery, persistent checkpoints, resource budgeting, safety controls, and evidence-based verification.
3. **Scholarship Discovery Agent** *(Planned)*
   Our flagship end-to-end agent operating on the shared harness to search live scholarship sources, analyze student eligibility, verify findings against real sources, and generate downloadable scholarship spreadsheets.

## Product Objectives

- Deliver a genuinely functional agent studio and execution harness rather than simulated UI demos.
- Run all agents—including the Scholarship Discovery Agent—through a single shared dynamic harness.
- Maintain strict separation between client-safe public configuration and server-side secrets.
- Verify every checkpoint with automated type checking, linting, unit tests, production builds, and browser end-to-end tests.

## Technology Stack

### Currently Installed (Checkpoint 01 Foundation)
- **Framework:** Next.js `16.5.1` (App Router, `src/` directory)
- **UI & Styling:** React `19.3.1`, TypeScript `5.x`, Tailwind CSS `4.3.3`, shadcn/ui (`base-nova`), Lucide React `1.90.0`
- **Validation:** Zod `4.6.7`
- **Testing & Quality:** Vitest `5.1.2`, Playwright `1.66.0`, ESLint `9.39.5`
- **Runtime & Tooling:** Node.js, npm

### Planned for Subsequent Checkpoints
- **Database:** Supabase PostgreSQL
- **AI & Research:** Google Gen AI SDK, Gemini API, Tavily Search and Extract APIs
- **Spreadsheet Export:** ExcelJS
- **Hosting:** Vercel

## Planned Project Architecture

```text
dynamic-agent-studio/
├── src/
│   ├── app/                  # Next.js App Router pages, layout, global styles
│   ├── components/
│   │   ├── ui/               # shadcn/ui primitives
│   │   ├── layout/           # App shell and navigation (planned)
│   │   ├── dashboard/        # Overview views (planned)
│   │   ├── studio/           # Agent builder UI (planned)
│   │   ├── workspace/        # Execution workspace UI (planned)
│   │   └── harness-inspector/# Live harness telemetry & checkpoints (planned)
│   ├── core/
│   │   ├── harness/          # Shared dynamic execution engine (planned)
│   │   ├── context/          # Adaptive context management (planned)
│   │   ├── recovery/         # Loop prevention & failure recovery (planned)
│   │   ├── verification/     # Evidence-based verification (planned)
│   │   ├── checkpoints/      # Persistent execution checkpoints (planned)
│   │   ├── capabilities/     # Dynamic tool/skill selection (planned)
│   │   ├── resources/        # Budget & rate management (planned)
│   │   ├── safety/           # Guardrails & policy enforcement (planned)
│   │   └── telemetry/        # Execution traces & metrics (planned)
│   ├── providers/            # Model provider adapters (planned)
│   ├── tools/                # External tool integrations (planned)
│   ├── skills/               # Reusable agent skill modules (planned)
│   ├── templates/            # Built-in agent templates (planned)
│   ├── lib/                  # Shared utilities and validated configuration
│   ├── hooks/                # React client hooks (planned)
│   └── types/                # Shared TypeScript contracts (planned)
├── supabase/
│   └── migrations/           # PostgreSQL schema migrations (planned)
├── tests/
│   ├── unit/                 # Vitest unit tests
│   ├── integration/          # Integration tests (planned)
│   ├── evaluation/           # Agent evaluation suites (planned)
│   └── e2e/                  # Playwright end-to-end tests
├── docs/                     # Build status and architecture notes
├── public/                   # Static assets
├── .env.example              # Tracked environment variable template
└── package.json
```

## Local Installation

```bash
git clone <repository-url>
cd Edvinci
npm install
```

## Environment Configuration

Copy `.env.example` to `.env.local` when integrating external providers in later checkpoints:

```bash
cp .env.example .env.local
```

> **Note:** Checkpoint 01 does not require any external API keys or Supabase credentials to run locally or pass tests. Never commit `.env.local` or any real secrets.

## Available npm Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `npm run dev` | Start the Next.js development server |
| `build` | `npm run build` | Create an optimized production build |
| `start` | `npm run start` | Serve the production build |
| `lint` | `npm run lint` | Run ESLint across the repository |
| `typecheck` | `npm run typecheck` | Run TypeScript compiler checks (`tsc --noEmit`) |
| `test` | `npm run test` | Run Vitest unit tests |
| `test:watch` | `npm run test:watch` | Run Vitest in watch mode |
| `test:e2e` | `npm run test:e2e` | Run Playwright end-to-end tests |

## Current Development Status

- **Implemented (Checkpoint 01):** Next.js App Router + TypeScript + Tailwind CSS + shadcn/ui foundation, modular directory structure, dark graphite design theme, minimal verification landing page, Zod-validated public app configuration, environment template & `.gitignore` protections, Vitest unit test, and Playwright smoke test.
- **Not Yet Implemented:** Dynamic AI Harness engines, Agent Studio builder, Scholarship Discovery Agent, Gemini/Tavily integrations, Supabase schema/connections, ExcelJS exports, and authentication.

See [docs/BUILD_STATUS.md](docs/BUILD_STATUS.md) for detailed checkpoint tracking.

## AI Assistant & Dependency Disclosure

- Project scaffolding, configuration, and initial documentation were prepared with AI engineering assistance during Edvinci AI Hackathon 2026.
- Foundation packages are restricted to Next.js, React, Tailwind CSS, shadcn/ui (`@base-ui/react`, `class-variance-authority`, `cn`, `tw-animate-css`), `lucide-react`, `zod`, TypeScript, ESLint, Vitest, and Playwright.

## Development Roadmap Summary

- **Checkpoint 01:** Project initialization, foundation tooling, modular architecture, and GitHub setup.
- **Upcoming Checkpoints:** Supabase schema & persistence, Dynamic AI Harness core modules, Gemini & Tavily provider/tool integration, Agent Studio UI, Scholarship Discovery Agent + ExcelJS export, verification & evaluation suite, and Vercel deployment.
