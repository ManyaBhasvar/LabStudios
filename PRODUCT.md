# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Students, researchers, and hackathon evaluators testing real-world multi-step task agents without writing orchestration code.
- **Usage scene:** Desktop-first productivity console (`1280px+`) with responsive tablet and mobile access (`390px+`), used in focused sessions to inspect agent capabilities, template specifications, and verified run history.

## Product Purpose

Dynamic AI Agent Studio lets users define, inspect, and execute task-specific AI agents running on a shared Dynamic AI Harness—turning open-ended requests (such as discovering verified scholarships) into reproducible, evidence-backed deliverables (like 3-sheet Excel workbooks).

## Positioning

Unlike prompt wrappers or fragile single-loop chatbots, every agent runs through one shared adaptive harness enforcing bounded budgets, persistent checkpoints, crash reconciliation, safety kernels, human approvals, and primary-source verification.

## Operating Context

- Isolated anonymous **Demo Workspace** sessions backed by HMAC-signed `HttpOnly` cookies (`das_demo_session`) rather than account sign-in/password flows.
- Core pillars implemented: Backend Dynamic AI Harness (Checkpoints 01–08), flagship Scholarship Discovery Agent engine (Checkpoint 09), App Shell / Dashboard / My Agents / Templates (Checkpoint 10), Functional No-Code Agent Studio (Checkpoint 11), and Checkpoint 12 Agent Workspace, Live Execution APIs, and Dynamic Harness Inspector.

## Capabilities and Constraints

- **Implemented:** Landing page (`/`), Dashboard (`/dashboard`), My Agents (`/agents`), Template Registry gallery (`/templates`), Functional No-Code Agent Studio (`/studio/new`, `/studio/[id]`), Scholarship Discovery Template Setup (`/templates/scholarship-discovery`), Agent Workspace & Dynamic Harness Inspector (`/workspace/[id]`), `/api/health`, `/api/session`, `/api/agents`, `/api/agents/[id]`, `/api/templates/scholarship-discovery/instantiate`, `/api/runs`, `/api/runs/[id]`, `/api/runs/[id]/events`, `/api/runs/[id]/advance`, `/api/runs/[id]/pause`, `/api/runs/[id]/resume`, `/api/runs/[id]/stop`, and `/api/runs/[id]/input`.
- **Deferred (Checkpoint 13):** Interactive human-approval decision UI & protected deletion execution controls, private artifact download endpoints/buttons, and dedicated run history view.
- **Hard constraints:** Zero fabricated statistics, zero cross-owner data exposure, no background execution on page load (closing the browser pauses client-driven stepping cleanly until explicit Resume), and honest empty/error states.

## Brand Commitments

- **Product Name:** Dynamic AI Agent Studio (Edvinci AI Hackathon 2026 — PS-04; repository `LabStudios`).
- **Tagline:** "You define the agent. We make it reliable."
- **Voice:** Clear, direct, technical-operational language.

## Evidence on Hand

- Eight-table PostgreSQL schema in Supabase with private artifact storage (`artifacts`), live Gemini + Tavily integration, and verified `.xlsx` outputs tested end-to-end.
- Missing workspace records must show explicit zero counts and helpful empty states rather than seeded samples.

## Product Principles

1. **Function before decoration:** High signal-to-noise hierarchy aligned with modern developer productivity consoles.
2. **Honest system state:** Distinguish loading, error, zero records, verified results, and deferred capabilities transparently.
3. **Owner-scoped isolation:** Every database metric, agent listing, and execution summary originates strictly from validated server-side demo ownership.

## Accessibility & Inclusion

- WCAG 2.1 AA contrast floors (`>= 4.5:1` body text, `>= 3:1` UI boundaries/large text).
- Full keyboard navigation, visible focus rings, screen-reader status labels (`aria-live` & text paired with status icons/badges), and strict `prefers-reduced-motion` support.
