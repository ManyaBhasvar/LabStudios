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
