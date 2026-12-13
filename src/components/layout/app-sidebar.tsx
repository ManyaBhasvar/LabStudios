"use client";

import { useState } from "react";
import { PanelLeftClose, PanelLeftOpen, ShieldCheck } from "lucide-react";
import { SidebarNavList } from "@/components/layout/sidebar-nav-list";
import { GuardedLink } from "@/components/layout/unsaved-navigation-context";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatShortWorkspaceId } from "@/lib/dashboard/formatters";
import { cn } from "@/lib/utils";

export function AppSidebar({ workspaceId }: { workspaceId: string | null }) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      aria-label="Primary sidebar"
      className={cn(
        "hidden shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-[var(--duration-panel)] ease-[var(--ease-panel)] lg:flex lg:flex-col",
        collapsed ? "lg:w-14" : "lg:w-60"
      )}
    >
      <div
        className={cn(
          "flex h-12 shrink-0 items-center border-b border-sidebar-border px-3",
          collapsed ? "justify-center" : "justify-between gap-2"
        )}
      >
        <GuardedLink
          href="/"
          title="Dynamic AI Agent Studio"
          className={cn(
            "flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-[13px] font-medium tracking-tight text-foreground outline-none transition-colors duration-[var(--duration-state)] hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring",
            collapsed && "sr-only"
          )}
        >
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground"
          >
            DA
          </span>
          <span className="truncate">Agent Studio</span>
        </GuardedLink>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-[var(--duration-state)] hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {collapsed ? (
            <PanelLeftOpen className="size-4" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <PanelLeftClose className="size-4" strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>
      </div>

      <SidebarNavList collapsed={collapsed} />

      <div className="border-t border-sidebar-border p-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <div
                tabIndex={0}
                className={cn(
                  "flex cursor-default items-center rounded-md border border-border bg-background/60 p-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  collapsed ? "justify-center" : "flex-col items-stretch gap-1"
                )}
              />
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck
                  className="size-3.5 shrink-0 text-primary-text"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                {!collapsed ? <span>Demo Workspace</span> : null}
              </span>
              {!collapsed ? (
                <span className="font-mono text-muted-foreground tabular-nums">
                  {formatShortWorkspaceId(workspaceId)}
                </span>
              ) : null}
            </div>
            {!collapsed ? (
              <p className="text-[11px] text-muted-foreground">
                Signed browser isolation
              </p>
            ) : null}
          </TooltipTrigger>
          <TooltipContent side="right">
            Isolated Demo Workspace ({formatShortWorkspaceId(workspaceId)}) scoped by HttpOnly signed cookie.
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}
