# Project Context — Dynamic AI Agent Studio

## UI/Motion

- **Design System Source of Truth:** [src/app/globals.css](file:///d:/Edvinci/src/app/globals.css) and [DESIGN.md](file:///d:/Edvinci/DESIGN.md), paired with [PRODUCT.md](file:///d:/Edvinci/PRODUCT.md).
- **Selected Component Foundation:** `shadcn/ui` (`base-nova` preset using `@base-ui/react` primitives, Tailwind CSS v4, and `lucide-react` icons). Installed components: `alert`, `badge`, `button`, `card`, `checkbox`, `dialog`, `input`, `label`, `progress`, `scroll-area`, `select`, `separator`, `sheet`, `skeleton`, `switch`, `tabs`, `textarea`, `tooltip`.
- **Motion Library:** `animejs` (`^5.0.1`) using named ESM imports (`createScope`, `animate`, `stagger`).
- **Motion Budget Classification:** **Subtle / Utility (`Operate` mode)** — functional state feedback (`100ms–150ms` CSS transitions for hover/focus) and restrained one-time initial entrance staggers (`<= 250ms`, `translateY(8px -> 0)` + opacity only) via scoped React refs (`createScope`). No decorative bounce, particle, parallax, or continuous background animations.
- **Shared Motion Tokens (`src/app/globals.css`):**
  - `--duration-instant: 100ms`
  - `--duration-fast: 150ms`
  - `--duration-base: 250ms`
  - `--duration-slow: 400ms`
  - `--duration-page: 600ms`
  - `--ease-standard: cubic-bezier(0.4, 0, 0.2, 1)`
  - `--ease-decelerate: cubic-bezier(0, 0, 0.2, 1)`
  - `--ease-accelerate: cubic-bezier(0.4, 0, 1, 1)`
- **Target Device & Browser Matrix:** Desktop-first productivity workspace (`1440×900`, `1280×800`) adapting cleanly to tablet (`768×1024`) and mobile (`390×844`) across Chromium, Firefox, and Safari with full `prefers-reduced-motion` bypass.
- **Design Decisions & Approved Deviations:**
  - Retained existing `Geist` (`--font-geist-sans`) + `Geist_Mono` (`--font-geist-mono`) typography from Checkpoint 01 rather than introducing additional Google Fonts, preserving fast font loading and single-family `Operate`-mode precision.
  - Preserved `@base-ui/react` `render` prop conventions rather than switching to Radix `asChild`.
  - Used a single hairline-divided summary strip on the dashboard rather than repetitive icon-boxed metric cards, minimizing visual noise and card nesting.
  - Structured the Checkpoint 11 Agent Studio (`/studio/new`, `/studio/[id]`) using sticky left section navigation, flat hairline-divided configuration sections (zero nested card-inside-card boxes), and a sticky right live summary panel, paired with `bg-background/75` scrim dialogs matching `sheet.tsx`.
  - Structured the Checkpoint 12 Agent Workspace (`/workspace/[id]`) as a responsive 3-pane desktop IDE layout (`230px` Run Sidebar | fluid Execution Stream | `360px` Dynamic Harness Inspector with `Config`, `Intel`, `Usage`, `Verify` tabs) bounded on `xl` (`max-h-[calc(100vh-10.5rem)]`) so all three columns balance inside the first viewport (`1280×800`) without stretching past the fold, and collapsing into an `Execution` / `Harness Inspector` view switcher plus `Runs` `Sheet` on mobile (`390×844`).
  - Added Checkpoint 13 Interactive Approval cards (`ApprovalCard`, `ApprovalConfirmationDialog`, read-only `ApprovalHistory`), private artifact download cards/buttons (`ArtifactCard`, `ArtifactDownloadButton`), and Persistent Run History (`/history`) using flat hairline-divided containers (`border-y divide-border`, eliminating card-inside-card nesting) and WCAG AA+ destructive confirmation contrast (`bg-card border-warning/55`, `bg-destructive/25 text-foreground`).
