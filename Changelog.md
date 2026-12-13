# Changelog

## [2026-12-12 18:00]

### [Category: UI]
- **Design Skills Applied:**
  - `ui-ux-pro-max`: Queried app-shell layout density (`--density 7 --motion 3`), accessibility focus/navigation rules (`--domain ux`), Next.js App Router RSC boundaries (`--stack nextjs`), and developer typography pairings (`--domain typography`).
  - `impeccable`: Followed `Operate` mode depth (`operate.md`), `craft-floor.md` ban compliance (removed kicker overuse, card-inside-card repetition, and decorative icon tiles), initialized [PRODUCT.md](file:///d:/Edvinci/PRODUCT.md) and [DESIGN.md](file:///d:/Edvinci/DESIGN.md), and ran `npx impeccable detect` against source and rendered views.
  - `shadcn`: Inspected `shadcn info` (`base-nova` / `@base-ui/react`), installed `separator`, `skeleton`, `sheet`, and `tooltip`, verified installed component definitions, and applied `TooltipProvider` + Base UI `render` props + `gap-*` stacks.
  - `anime-js`: Installed `animejs` (`5.0.1`) and implemented scoped reduced-motion-aware `createScope` entrance motion (`DashboardMotionGroup` / `SurfaceReveal`) using CSS motion tokens.
  - `UISKILL.md`: Completed Phase 0 discovery, preserved existing OKLCH design tokens while adding semantic status + motion custom properties, enforced Definition of Done checks across viewports, and updated [Context.md](file:///d:/Edvinci/Context.md).
- **UI & Motion Changes:**
  - Extended `src/app/globals.css` with semantic status tokens (`--success`, `--warning`, `--info`) and motion duration/easing custom properties, plus scrollbar/selection styling and `prefers-reduced-motion` safety.
  - Built reusable App Shell (`AppShell`, `AppSidebar`, `AppHeader`, `MobileNavigation`, `PageContainer`) under `(app)/layout.tsx`.
  - Built server-only owner-scoped dashboard & listing read model (`src/lib/dashboard/workspace-data.ts`) backed by verified `das_demo_session` cookies and `<Suspense>` boundaries for Next.js 16 `cacheComponents` compatibility.
  - Built `/dashboard`, `/agents`, `/templates`, and `loading.tsx` skeletons with honest zero counts, real template registry integration (`Scholarship Discovery Agent`), accessible `StatusBadge` icons/text, and landing-page CTA entry into `/dashboard`.
- **Accessibility & Responsive Refinements:**
  - Added skip-to-content landmark link, keyboard focus rings, `tabular-nums`, semantic `<nav>`/`<main>`/`<header>` landmarks, mobile `Sheet` drawer with focus management, and 0 horizontal overflow verification at `1440×900`, `1280×800`, `768×1024`, and `390×844`.
- **Audit Results:** `npx impeccable detect` executed cleanly; `npm run lint`, `npm run typecheck`, unit/integration/build/Playwright E2E tests verified.

## [2026-12-12 21:05]

### [Category: UI]
- **Design Skills Applied:**
  - `ui-ux-pro-max`: Queried three-panel editor composition and accessible form validation (`three panel editor configuration form builder dark`, `form validation accessible errors labels`), preserving input state on validation failures and focusing first invalid fields.
  - `impeccable`: Eliminated `[nested-cards]` warnings across Agent Studio and Template Setup by replacing inner bordered boxes inside `<Card>` with flat hairline-divided `<section>` blocks (`divide-y divide-border`) and surface-tinted fieldsets, calibrated privacy notice line length, and matched `Dialog` overlay backdrop (`bg-background/75`) to `Sheet`.
  - `shadcn`: Installed `input`, `textarea`, `label`, `select`, `switch`, `checkbox`, `alert`, and `dialog` primitives (`base-nova` / `@base-ui/react`); used `buttonVariants` on semantic `<Link>` actions (`Create Agent`, `Edit Agent`, `Use Template`).
  - `anime-js`: Added scoped `createScope` transitions (`animate` on save confirmation and error alert reveals with `prefers-reduced-motion` bypass) alongside `MotionStaggerGroup`.
  - `UISKILL.md`: Maintained OKLCH design tokens, WCAG AA contrast, fixed `en-US` number formatting to prevent SSR/client locale hydration mismatches, and updated `PRODUCT.md`, `DESIGN.md`, `Context.md`, and `Changelog.md`.
- **UI & Functionality Changes:**
  - Built Checkpoint 11 Agent Studio (`src/components/studio/*`, `/studio/new`, `/studio/[id]`) with sticky section navigation, live summary computed strictly from form state, two-tier client + server Zod validation, explicit output/tool mismatch repair button, optimistic `updatedAt` concurrency (`409` conflict handling), read-only `Permissions` and `HARD_BUDGET_LIMITS` bounds, and accessible unsaved-changes confirmation `Dialog` + `beforeunload` warning.
  - Built privacy-first `ScholarshipProfileForm` and `ScholarshipTemplateSetup` (`/templates/scholarship-discovery`) supporting `Load Sample Profile` (`SAMPLE_DEMO_STUDENT_PROFILE`) in client state, explicit `not_provided` toggles so missing scores/income never coerce to `0`, and owner-scoped template instantiation via `POST /api/templates/scholarship-discovery/instantiate`.
  - Connected real Checkpoint 11 CTAs on `/dashboard`, `/agents`, `/templates`, and `APP_NAVIGATION_GROUPS` (`Agent Studio`).
- **Accessibility & Responsive Refinements:**
  - Added `<label htmlFor>` bindings, `aria-invalid`, `aria-describedby`, `role="alert"` error banners, fixed-locale `.toLocaleString("en-US")`, and verified responsive layout with zero horizontal overflow at `1440×900`, `1280×800`, and `390×844`.

## [2026-12-12 22:15]

### [Category: UI]
- **Design Skills Applied:**
  - `ui-ux-pro-max`: Queried three-panel execution workspace composition, `aria-live` incremental polling progress, and keyboard tab panels (`agent execution workspace live timeline inspector three panel dark`, `accessible live region status updates polling progress`, `tabs keyboard navigation`, `error recovery loading feedback`).
  - `impeccable`: Inspected live rendered Workspace (`npx impeccable detect --cdp 9222 --no-advisory`), identified desktop `first-viewport-column-overflow` (center stream stretched `241%` vs inspector `97%`), balanced desktop `xl:` column heights (`max-h-[calc(100vh-10.5rem)] overflow-y-auto`), and verified `0` primary findings on `1280×800` and `390×844` plus `0` findings across `npx impeccable detect src/` (`255` files).
  - `shadcn`: Installed `tabs`, `progress`, and `scroll-area` primitives (`@base-ui/react` render function pattern for `ProgressValue`), `Sheet` for mobile runs drawer, and `Dialog` confirmation modal for `Stop Run`.
  - `anime-js`: Retained existing `MotionStaggerGroup` and CSS motion tokens for subtle `Operate`-mode transitions with full `prefers-reduced-motion` bypass.
  - `UISKILL.md`: Maintained single-DOM grid layout (preventing duplicate HTML IDs across desktop/mobile toggle), WCAG AA status contrast, explicit Checkpoint 13 boundaries, and updated `PRODUCT.md`, `DESIGN.md`, `Context.md`, and `Changelog.md`.
- **UI & Functionality Changes:**
  - Built `/workspace/[id]` (`src/app/(app)/workspace/[id]/page.tsx`, `loading.tsx`), client execution controller (`src/hooks/use-agent-run.ts`, `use-run-events.ts`, `src/lib/runs/client.ts`), and 13 Workspace + 12 Dynamic Harness Inspector components (`src/components/workspace/*`, `src/components/harness-inspector/*`).
  - Added `"Open Workspace"` entry navigation across `/agents`, `/dashboard` recent agents, `/studio/[id]` (guarded by unsaved-changes check), and `APP_NAVIGATION_GROUPS` without adding Checkpoint 13 approval action buttons or artifact download buttons.
  - Added secure owner-scoped Run APIs (`GET`/`POST /api/runs`, `GET /api/runs/[id]`, `GET /api/runs/[id]/events`, `POST /api/runs/[id]/{advance,pause,resume,stop,input}`) bound strictly to `executionMode: "dynamic"` and signed `das_demo_session` ownership.
- **Accessibility & Responsive Refinements:**
  - Added `aria-live="polite"` execution status banners, keyboard-navigable Base UI tabs (`Config`, `Intel`, `Usage`, `Verify`), single-instance form/input controls across viewports, and zero horizontal overflow across `1440×900`, `1280×800`, and `390×844`.

## [2026-12-13 10:35]

### [Category: UI]
- **Design Skills Applied:**
  - `ui-ux-pro-max`: Applied `destructive confirmation dialog approval` and `table filter search history status` UX guidance (safe cancel focus on confirmation modal, Escape restoration, distinct empty-state vs filtered no-match guidance, loading/initiated/error download feedback).
  - `impeccable`: Audited Checkpoint 13 routes with `npx impeccable detect --cdp 9222 --no-advisory --json`; resolved `nested-cards` (`dl.grid` inside `ApprovalCard`) and `low-contrast` (`4.0:1` destructive button label over `bg-warning/10`), achieving `0` findings on desktop (`1280×800`) & mobile (`390×844`) across `/history` and populated approval `/workspace/[id]`, plus `0` findings across `npx impeccable detect src/` (`276` files).
  - `shadcn`: Composed `Dialog`, `Input`, `Label`, `Select`, `Badge`, `Button`, and `Alert` (`@base-ui/react`) with full cardless hairline-divided history rows and `ArtifactCard` states.
  - `anime-js`: Added scoped `createScope` entrance feedback on `ApprovalCard` (`opacity` + `translateY(6px -> 0)`, `200ms`, `out(2)`) and reused `MotionStaggerGroup` on `/history` rows with strict `prefers-reduced-motion` bypass.
  - `UISKILL.md`: Maintained OKLCH token harmony, keyboard focus trapping/restoration on destructive confirmation dialogs, non-color-only state badges, and updated `PRODUCT.md`, `DESIGN.md`, `Context.md`, and `Changelog.md`.
- **UI & Functionality Changes:**
  - Added interactive approval request & resolution UI (`src/components/approvals/*`) + read-only `ApprovalHistory` trail inside Harness Inspector `Verify → SafetyPanel`.
  - Replaced Checkpoint 13 placeholder in `ArtifactSummary` with functional `Download Excel` / `Download Markdown` buttons (`src/components/artifacts/*`) wired to `GET /api/artifacts/[artifactId]/download`, preserving deleted metadata as `Deleted` without active download buttons.
  - Built `/history` (`src/app/(app)/history/`, `src/components/history/*`) with agent/status/search filters, pagination, immutable snapshot labels, and updated `APP_NAVIGATION_GROUPS` (`Activity → History`, `Build → Agent Studio`) + Dashboard `View History` / `Open Run` links.
- **Accessibility & Responsive Refinements:**
  - Verified focus starts cleanly on `Cancel (Keep Artifact)` and restores to opener on `Escape`, `aria-live="polite"` download status updates, clean responsive wrapping across `1440×900`, `1280×800`, `768×1024`, and `390×844`, and fixed Playwright `caret: "initial"` screenshot handling cleanly.

## [2026-12-13 19:15]

### [Category: UI]

- **Design Reference:** Applied the supplied Stitch design system (dark `#0E0F12` canvas, `#15171C` panels, `#1B1E25` elevated surfaces, `#262A33` borders, `#4F46E5` primary action, Inter + JetBrains Mono) across every existing page.
- **Application Shell:** Compact 48px utility header, 240px collapsible sidebar rail with grouped navigation and active indicator, guarded links, signed Demo Workspace badge, and a functional light/dark theme toggle backed by an inline bootstrap script (no hydration mismatch).
- **Pages:** Redesigned landing page, Dashboard (stat strip, recent activity, recent agents, featured template), My Agents directory, Agent Studio (section rail, form, sticky live summary), Scholarship profile setup, three-panel Agent Workspace with Dynamic Harness Inspector, artifact cards, and Run History.
- **Tokens & Typography:** Semantic CSS variables for surfaces, status colours and motion durations; tabular numerals for counters, durations and timestamps; status communicated by label plus dot, never colour alone; `partially_completed` keeps its own orange treatment.
- **Verification:** `npm run lint`, `npm run typecheck`, `npm test` (211/211), `npm run build` (17 routes) and a production route sweep all pass. A live custom-agent run completed as `partially_completed` with one verified result and a downloadable workbook, then resumed from a provider pause without losing checkpoints.
