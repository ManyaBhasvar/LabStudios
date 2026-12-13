---
name: Dynamic AI Agent Studio
description: You define the agent. We make it reliable.
colors:
  graphite-bg: "oklch(0.115 0.006 264)"
  sidebar-surface: "oklch(0.135 0.007 264)"
  charcoal-surface: "oklch(0.155 0.008 264)"
  muted-surface: "oklch(0.19 0.008 264)"
  text-primary: "oklch(0.96 0.004 264)"
  text-muted: "oklch(0.7 0.012 264)"
  indigo-accent: "oklch(0.51 0.22 268)"
  indigo-text: "oklch(0.78 0.14 268)"
  emerald-success: "oklch(0.69 0.16 158)"
  amber-warning: "oklch(0.78 0.15 75)"
  red-danger: "oklch(0.65 0.2 24)"
  info-sky: "oklch(0.72 0.13 230)"
typography:
  heading:
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  body:
    fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "var(--font-geist-mono), ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.indigo-accent}"
    textColor: "#fafafa"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  surface-panel:
    backgroundColor: "{colors.charcoal-surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "16px"
---

# Design System: Dynamic AI Agent Studio

## Overview

**Creative North Star: "The Precision Console"**
Dynamic AI Agent Studio uses an understated dark graphite workspace built for clarity during technical workflows. Interfaces rely on cool-tinted charcoal layers, 1px hairline borders, crisp alignment, and restrained indigo accents rather than decorative glows, gradients, or heavy shadows.

**Key Characteristics:**
- **Operate-mode clarity** across `/dashboard`, `/agents`, `/templates`, `/studio/new`, `/studio/[id]`, `/templates/scholarship-discovery`, `/workspace/[id]`, and `/history`.
- **Intentional surface hierarchy** (graphite canvas → sidebar layer → charcoal panels) with hairline section dividers in multi-section editors (`divide-y divide-border`) rather than nested cards inside cards.
- **Status states** combine semantic color, crisp Lucide icons, and accessible text labels.

## Colors

All surfaces and borders are tinted slightly cool (`264deg` hue in OKLCH) to eliminate dead pure blacks and flat grays.

### Primary & Neutral
- **Graphite Canvas (`--background`)**: `oklch(0.115 0.006 264)` — Main application viewport.
- **Sidebar Layer (`--sidebar`)**: `oklch(0.135 0.007 264)` — Persistent desktop navigation rail and top header chrome.
- **Charcoal Surface (`--card`)**: `oklch(0.155 0.008 264)` — Grouped workspace modules, metric strips, and cards.
- **Elevated Muted (`--muted`)**: `oklch(0.19 0.008 264)` — Subtle hover/table headers and skeleton placeholders.
- **Hairline Border (`--border`)**: `oklch(1 0 0 / 9%)` — Structural section separation without heavy drop shadows.
- **Primary Indigo (`--primary`)**: `oklch(0.51 0.22 268)` — Solid button fills paired with `#fafafa` foreground (`>= 4.5:1` WCAG AA contrast verified).
- **Legible Indigo Text (`--primary-text`)**: `oklch(0.78 0.14 268)` — High-contrast indigo text, icons, and badge labels on dark graphite/charcoal surfaces (`>= 7:1` contrast).

### Semantic Status
- **Success (`--success`)**: `oklch(0.69 0.16 158)` — Completed runs and verified outputs.
- **Warning (`--warning`)**: `oklch(0.78 0.15 75)` — Paused, awaiting input/approval, and partial completion states.
- **Destructive (`--destructive`)**: `oklch(0.65 0.2 24)` — Failed runs, stopped states, and error callouts.
- **Info (`--info`)**: `oklch(0.72 0.13 230)` — Running execution and active workspace tags.

## Typography

- **Primary Sans (`--font-geist-sans`):** Carries page headings, panel titles, navigation links, tables, and body text (`14px` UI baseline, `24px` page headings with `-0.02em` tight tracking).
- **Monospace (`--font-geist-mono`):** Reserved exclusively for workspace IDs, tool/template identifiers, token metrics, and timestamps with `tabular-nums`.

## Layout

- **App Shell:** Persistent `240px` desktop sidebar (`lg:w-60`), sticky `56px` application header (`h-14`), main workspace supporting full-width studio/inspector panels (`max-w-7xl` container by default with extensible `fullWidth` support for Checkpoint 11–13).
- **Responsive Matrix:** Verified across `1440×900`, `1280×800`, `768×1024`, and `390×844` using shadcn `Sheet` drawer for mobile navigation.

## Elevation & Depth

Tonal surface differentiation and `1px` borders define hierarchy rather than drop shadows or glassmorphism; overlays (`Sheet`, `Tooltip`) use clean high-contrast popovers.

## Shapes

Controlled radii (`6px`–`10px`, matching `--radius: 0.625rem`). Avoid pill overuse outside concise status/tool badges (`rounded-md`/`rounded-full` badges only).

## Components

Built exclusively on `shadcn/ui` (`base-nova` / `@base-ui/react` primitives + Lucide icons): `Button`, `Badge`, `Card`, `Separator`, `Skeleton`, `Sheet`, `Tooltip`.

## Do's and Don'ts

- **Do:** Keep navigation links strictly tied to implemented routes, include text + icon on status indicators, pair tabular numerals on all metrics, and honor `prefers-reduced-motion`.
- **Don't:** Add floating purple glows, card-inside-card nesting, eyebrow kickers above titles, placeholder "Coming Soon" action buttons masquerading as working actions, or fake statistics.
